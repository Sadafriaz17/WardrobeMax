"""Stage B: CatVTON deployed as a Modal app with a persistent web endpoint.

This is the real deployment target (Stage A in tryon.py is throwaway
plumbing). Not deployed yet -- see README.md "Deploying" section. Once
`modal deploy` has been run, its printed URL goes into TRYON_ENDPOINT_URL
and tryon.py's get_tryon_result() calls it directly, without any change to
that function's signature.

Mirrors the model-loading path of the public zhengchong/CatVTON Hugging
Face Space (verified working there as of 2026-08-01), restricted to the
core mask-based CatVTONPipeline + AutoMasker -- we don't need that Space's
extra Flux / Pix2Pix / mask-free variants for this contract.
"""

import base64
import io
import os
import sys
import time
import uuid

import modal
from fastapi import Header, HTTPException
from pydantic import BaseModel

app = modal.App("catvton-tryon")

# Set the moment this module starts executing in a container -- as close to
# "container start" as we can measure from inside the container itself.
# Everything else in this file times phases relative to this. Module-level,
# so it's set exactly once per container lifetime (cold start), not per
# request -- warm requests reuse the same container and this same value.
#
# CAVEAT (found via real testing, not theoretical): on a container that
# restores from a memory snapshot (see load_cpu/load_gpu below), this line
# does NOT re-run -- the snapshot restore skips straight past module-level
# code that already executed before the snapshot was taken. So on a
# restored container, this value is whatever it was when the snapshot was
# originally created, not this container's real start time -- any
# "since_container_start"-style duration logged after a restore is
# meaningless (observed 32s/365s in testing, neither real). The per-phase
# duration=... fields (computed from two live monotonic() calls within the
# same method invocation) stay accurate regardless -- trust those, not
# since_container_start, once snapshots are involved.
_T_CONTAINER_START = time.monotonic()


def _log_phase(phase: str, **durations: float) -> None:
    """Timestamped, greppable phase log -- `modal app logs` / the Modal
    dashboard captures stdout, so this is our measurement evidence without
    needing a separate observability stack."""
    parts = " ".join(f"{k}={v:.2f}s" for k, v in durations.items())
    print(f"[TIMING] {phase}  {parts}", flush=True)

WEIGHTS_DIR = "/vol/weights"
HF_HOME = f"{WEIGHTS_DIR}/hf-cache"
CATVTON_LOCAL_DIR = f"{WEIGHTS_DIR}/catvton"  # DensePose + SCHP + attention weights (path-based, not from_pretrained)
CATVTON_SRC_DIR = "/root/catvton_src"  # vendored model/ package + utils.py, not a pip package

BASE_CKPT = "booksforcharlie/stable-diffusion-inpainting"
VAE_CKPT = "stabilityai/sd-vae-ft-mse"
INFERENCE_STEPS = int(os.environ.get("TRYON_INFERENCE_STEPS", "30"))  # Space default is 50; traded for latency
GUIDANCE_SCALE = 2.5
IMAGE_SIZE = (768, 1024)  # (width, height) -- CatVTON's trained resolution

# The contract allows multiple garment_image_urls but the underlying model
# only accepts one garment per call, so we composite sequentially. If the
# request includes garment_types (optional, not part of the published JSON
# contract -- see tryon.py's get_tryon_result() for why), each garment's
# real type picks the right region; otherwise this positional order is the
# fallback, same heuristic as the Stage A stub in tryon.py.
_CLOTH_TYPE_BY_INDEX = ["upper", "lower", "overall"]

_TYPE_TO_CLOTH_TYPE = {
    "dress": "overall", "gown": "overall", "jumpsuit": "overall",
    "romper": "overall", "onesie": "overall", "overall": "overall",
    "shirt": "upper", "t-shirt": "upper", "tshirt": "upper", "blouse": "upper",
    "sweater": "upper", "blazer": "upper", "jacket": "upper", "top": "upper",
    "hoodie": "upper", "cardigan": "upper", "coat": "upper",
    "jeans": "lower", "trousers": "lower", "pants": "lower", "skirt": "lower",
    "shorts": "lower", "leggings": "lower",
}


def _cloth_type_for(garment_type, index):
    if garment_type:
        mapped = _TYPE_TO_CLOTH_TYPE.get(garment_type.strip().lower())
        if mapped:
            return mapped
    return _CLOTH_TYPE_BY_INDEX[min(index, len(_CLOTH_TYPE_BY_INDEX) - 1)]

weights_volume = modal.Volume.from_name("catvton-weights", create_if_missing=True)


def _download_weights():
    """Runs once at image build time; bakes weights into the Volume so
    they're never re-downloaded on cold start."""
    os.environ["HF_HOME"] = HF_HOME
    from huggingface_hub import snapshot_download

    # Pre-warm the HF cache so from_pretrained(repo_id) resolves offline at
    # runtime (these are referenced by repo id inside the vendored pipeline
    # code, not by local path).
    snapshot_download(BASE_CKPT)
    snapshot_download(VAE_CKPT)
    # CatVTON's own code loads DensePose/SCHP/attention weights by direct
    # local path (see model/cloth_masker.py, model/pipeline.py), not
    # from_pretrained -- this one needs a real local_dir copy, not just a
    # warmed HF cache.
    snapshot_download("zhengchong/CatVTON", local_dir=CATVTON_LOCAL_DIR)
    weights_volume.commit()


image = (
    modal.Image.debian_slim(python_version="3.10")
    .apt_install("git", "build-essential", "ninja-build", "libgl1", "libglib2.0-0")
    .pip_install(
        "torch==2.1.2",
        "torchvision==0.16.2",
        index_url="https://download.pytorch.org/whl/cu121",
    )
    .pip_install(
        "accelerate",
        "diffusers==0.31.0",
        # Pinned: unpinned resolves to transformers>=5, which requires
        # torch>=2.4 and silently disables its torch integration against our
        # pinned torch==2.1.2 (needed for detectron2 compatibility) -- breaks
        # CLIPImageProcessor/StableDiffusionSafetyChecker at import time.
        "transformers==4.46.3",
        "numpy<2",
        "opencv-python-headless",
        "pillow",
        "pyyaml",
        "scipy",
        "scikit-image",
        "tqdm",
        "huggingface_hub",
        "omegaconf",
        # densepose's data/video module imports av (PyAV) even though we
        # never touch video features -- part of the Space's own
        # requirements.txt, easy to miss when trimming to the core pipeline.
        "av",
        "fvcore",
        "cloudpickle",
        "pycocotools",
        "requests",
        "fastapi",
    )
    .run_commands(
        # detectron2/densepose need building from source; --no-build-isolation
        # so they build against the torch we just installed, not a fresh one.
        "pip install --no-build-isolation --no-deps "
        "'git+https://github.com/facebookresearch/detectron2.git'",
        "pip install --no-build-isolation --no-deps "
        "'git+https://github.com/facebookresearch/detectron2.git#subdirectory=projects/DensePose'",
        # Vendor CatVTON's model/ package (pipeline, AutoMasker, DensePose
        # and SCHP wrappers) and its root-level utils.py -- these aren't
        # published as a pip package, so pull the source directly. The HF
        # Space git repo has the same model/ tree as the GitHub repo.
        f"git clone --depth 1 https://huggingface.co/spaces/zhengchong/CatVTON {CATVTON_SRC_DIR}",
    )
    .env({"HF_HOME": HF_HOME})
    .run_function(_download_weights, volumes={WEIGHTS_DIR: weights_volume}, timeout=1800)
)


class TryOnRequest(BaseModel):
    person_image_url: str
    garment_image_urls: list[str]
    # Optional, not part of the published /shared/contracts/tryon_api
    # JSON schema (which only carries image URLs) -- see tryon.py's
    # get_tryon_result() docstring. Additive/backward-compatible: omitted,
    # the positional heuristic applies as before.
    garment_types: list[str] | None = None


@app.cls(
    image=image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_volume},
    # 10 min -- was 120s. Consecutive requests during a testing/demo
    # session now hit a warm container instead of re-paying cold start.
    scaledown_window=600,
    timeout=600,
    enable_memory_snapshot=True,  # see load_cpu/load_gpu split below
    # For a demo hour only -- keeps one container permanently warm (bills
    # continuously while set). Default 0 (scale-to-zero, normal billing).
    # To use: uncomment, deploy ~5-10 min before the demo, then redeploy
    # with it back at 0 (or just min_containers=0) right after.
    # min_containers=1,
    # Endpoint is public (no built-in Modal auth on fastapi_endpoint) --
    # this Secret backs the X-API-Key check at the top of tryon() below.
    # Added after finding real unattributed traffic in the logs (~11 POST
    # requests we didn't send) while investigating a cold-start anomaly --
    # see git history / README for the incident.
    #
    # catvton-tuning carries TRYON_INFERENCE_STEPS -- lets us swap the step
    # count between test runs (`modal secret create catvton-tuning
    # TRYON_INFERENCE_STEPS=<n> --force` + redeploy) without editing code,
    # for the step-count quality/latency test (see README "Cold-start
    # optimization"). Picked up once at container start, same as
    # os.environ.get's default below -- a warm container won't see a
    # changed value until it's replaced by a fresh deploy.
    secrets=[modal.Secret.from_name("catvton-api-key"), modal.Secret.from_name("catvton-tuning")],
)
class CatVTONService:
    @modal.enter(snap=True)
    def load_cpu(self):
        """Snapshot-eligible phase -- CUDA-independent only. Class
        *imports* (module-level code: defs, not instantiation) are safe
        here; GPU device state is not available during snapshotting, so
        anything that actually touches CUDA (constructing CatVTONPipeline/
        AutoMasker with device="cuda") is deliberately NOT here -- see
        load_gpu below. This split follows Modal's documented pattern
        (modal.com/docs/guide/memory-snapshots): imports/CPU state get
        captured once and restored near-instantly on every future cold
        start; only load_gpu (unsnapshotted) re-runs per cold start.
        """
        t_load_start = time.monotonic()
        _log_phase("load_cpu_start", since_container_start=t_load_start - _T_CONTAINER_START)

        import torch as _torch

        # Some torch/detectron2 version combos need torch.jit.script
        # neutered before detectron2/densepose import -- matches the
        # upstream Space's own workaround (see its app.py).
        _torch.jit.script = lambda f: f

        os.environ["HF_HOME"] = HF_HOME
        os.environ["HF_HUB_OFFLINE"] = "1"  # weights are baked in; skip network revision checks
        sys.path.insert(0, CATVTON_SRC_DIR)

        from diffusers.image_processor import VaeImageProcessor
        from model.cloth_masker import AutoMasker
        from model.pipeline import CatVTONPipeline
        from utils import resize_and_crop, resize_and_padding

        t_imports_done = time.monotonic()
        _log_phase("heavy_imports_done", duration=t_imports_done - t_load_start)

        self.torch = _torch
        self._resize_and_crop = resize_and_crop
        self._resize_and_padding = resize_and_padding
        # Stash class refs (not instances) for load_gpu to construct from --
        # only imports are snapshotted, actual construction happens after
        # restore, every cold start.
        self._VaeImageProcessor = VaeImageProcessor
        self._AutoMasker = AutoMasker
        self._CatVTONPipeline = CatVTONPipeline

    @modal.enter(snap=False)
    def load_gpu(self):
        """Runs after snapshot restore (or immediately after load_cpu on a
        snapshot-miss) -- every cold start, not captured/skipped. This is
        deliberately NOT folded into the snapshot: CatVTONPipeline/
        AutoMasker are constructed with device="cuda" directly (not a
        separate "build on CPU then .to('cuda')" step), and we don't have
        verified confidence the vendored classes support that split
        cleanly -- safer to leave this exactly as it worked before rather
        than guess on a live deployment. Real savings still come from
        load_cpu's imports being skipped on restore; this phase's own
        duration is unchanged from before the snapshot split."""
        t_gpu_start = time.monotonic()
        VaeImageProcessor = self._VaeImageProcessor
        AutoMasker = self._AutoMasker
        CatVTONPipeline = self._CatVTONPipeline

        self.pipeline = CatVTONPipeline(
            base_ckpt=BASE_CKPT,
            attn_ckpt=CATVTON_LOCAL_DIR,
            attn_ckpt_version="mix",
            weight_dtype=self.torch.float16,
            device="cuda",
            use_tf32=True,
            # This is a private dev/test deployment, not a public product --
            # the bundled SD safety checker (from booksforcharlie/stable-
            # diffusion-inpainting) is known to false-positive frequently on
            # benign photos (bare arms/torso, certain poses), silently
            # swapping the real result for a static NSFW placeholder image.
            # Revisit before this is ever exposed beyond the team.
            skip_safety_check=True,
        )
        self.automasker = AutoMasker(
            densepose_ckpt=os.path.join(CATVTON_LOCAL_DIR, "DensePose"),
            schp_ckpt=os.path.join(CATVTON_LOCAL_DIR, "SCHP"),
            device="cuda",
        )
        self.mask_processor = VaeImageProcessor(
            vae_scale_factor=8, do_normalize=False, do_binarize=True, do_convert_grayscale=True
        )

        t_ready = time.monotonic()
        # NOTE: _load_duration_s inherits _T_CONTAINER_START's post-restore
        # staleness (see that constant's own comment) -- reported by
        # health() below as best-effort, not guaranteed accurate once a
        # snapshot restore is involved. gpu_construction_duration_s is not
        # subject to that -- both its endpoints are live monotonic() calls
        # within this same load_gpu invocation, every cold start.
        self._load_duration_s = t_ready - _T_CONTAINER_START
        self._gpu_construction_duration_s = t_ready - t_gpu_start
        self._ready_at = t_ready
        _log_phase(
            "weights_loaded_model_ready",
            since_container_start=self._load_duration_s,
            gpu_construction_duration=self._gpu_construction_duration_s,
        )

    def _run_one(self, person_image, cloth_image, cloth_type: str, seed: int):
        person_image = self._resize_and_crop(person_image, IMAGE_SIZE)
        cloth_image = self._resize_and_padding(cloth_image, IMAGE_SIZE)
        mask = self.automasker(person_image, cloth_type)["mask"]
        mask = self.mask_processor.blur(mask, blur_factor=9)
        generator = self.torch.Generator(device="cuda").manual_seed(seed)
        return self.pipeline(
            image=person_image,
            condition_image=cloth_image,
            mask=mask,
            num_inference_steps=INFERENCE_STEPS,
            guidance_scale=GUIDANCE_SCALE,
            generator=generator,
        )[0]

    @modal.fastapi_endpoint(method="GET")
    def health(self, x_api_key: str | None = Header(default=None)) -> dict:
        """Cheap pre-demo warmup ping. Reaching this method at all means
        @modal.enter() (both phases) already completed for this container
        -- there's no separate "is it ready" check needed, the model is
        always loaded by the time any endpoint on this class can run. Runs
        no inference, so hitting it ~5 min before a demo forces the
        cold-boot cost onto this cheap call instead of someone's first
        real try-on. Same X-API-Key gate as tryon() -- an unauthenticated
        warmup ping is still a free way to trigger container boot cost for
        anyone, so this isn't left open just because it skips inference."""
        expected_key = os.environ.get("TRYON_API_KEY")
        if not expected_key or x_api_key != expected_key:
            raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key header")

        return {
            "ready": True,
            "gpu_construction_duration_s": round(self._gpu_construction_duration_s, 2),
        }

    @modal.fastapi_endpoint(method="POST")
    def tryon(self, request: TryOnRequest, x_api_key: str | None = Header(default=None)) -> dict:
        import requests
        from PIL import Image

        # Endpoint has no other auth -- check this before touching the
        # model or fetching any images, so an unauthorized/junk request
        # costs ~nothing (rejected before inference, not after).
        expected_key = os.environ.get("TRYON_API_KEY")
        if not expected_key or x_api_key != expected_key:
            raise HTTPException(status_code=401, detail="Missing or invalid X-API-Key header")

        request_id = uuid.uuid4().hex[:8]
        t_received = time.monotonic()
        _log_phase(
            f"request_received id={request_id} garments={len(request.garment_image_urls)}",
            since_container_start=t_received - _T_CONTAINER_START,
            since_model_ready=t_received - self._ready_at,
        )

        if not request.garment_image_urls:
            raise HTTPException(status_code=400, detail="garment_image_urls must not be empty")

        person_bytes = requests.get(request.person_image_url, timeout=30).content
        result_image = Image.open(io.BytesIO(person_bytes)).convert("RGB")

        t_inference_start = time.monotonic()
        _log_phase(
            f"inference_start id={request_id} inference_steps={INFERENCE_STEPS}",
            image_fetch_and_setup_duration=t_inference_start - t_received,
        )

        garment_types = request.garment_types or []
        for i, cloth_url in enumerate(request.garment_image_urls):
            cloth_bytes = requests.get(cloth_url, timeout=30).content
            cloth_image = Image.open(io.BytesIO(cloth_bytes)).convert("RGB")
            garment_type = garment_types[i] if i < len(garment_types) else None
            cloth_type = _cloth_type_for(garment_type, i)
            t_garment_start = time.monotonic()
            result_image = self._run_one(result_image, cloth_image, cloth_type, seed=42)
            _log_phase(f"garment_{i}_done id={request_id}", duration=time.monotonic() - t_garment_start)

        t_inference_done = time.monotonic()
        _log_phase(
            f"inference_done id={request_id}",
            inference_duration=t_inference_done - t_inference_start,
            total_request_duration=t_inference_done - t_received,
        )

        buf = io.BytesIO()
        result_image.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")

        # NOTE: base64 data URI, same shortcut as the Stage A stub, not a
        # hosted URL -- flagged here per README/PRD: coordinate with the
        # backend before this goes live, since it's a variant on the literal
        # "result_image_url" contract (a data: URI still works directly as
        # an <img src> or can be decoded, but isn't an https:// URL).
        _log_phase(f"response_ready id={request_id}", handler_total_duration=time.monotonic() - t_received)
        return {"result_image_url": f"data:image/png;base64,{encoded}"}
