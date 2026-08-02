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

import modal
from pydantic import BaseModel

app = modal.App("catvton-tryon")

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
    scaledown_window=120,  # idle seconds before scale-to-zero
    timeout=600,
)
class CatVTONService:
    @modal.enter()
    def load(self):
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

        self.torch = _torch
        self._resize_and_crop = resize_and_crop
        self._resize_and_padding = resize_and_padding

        self.pipeline = CatVTONPipeline(
            base_ckpt=BASE_CKPT,
            attn_ckpt=CATVTON_LOCAL_DIR,
            attn_ckpt_version="mix",
            weight_dtype=_torch.float16,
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

    @modal.fastapi_endpoint(method="POST")
    def tryon(self, request: TryOnRequest) -> dict:
        import requests
        from fastapi import HTTPException
        from PIL import Image

        if not request.garment_image_urls:
            raise HTTPException(status_code=400, detail="garment_image_urls must not be empty")

        person_bytes = requests.get(request.person_image_url, timeout=30).content
        result_image = Image.open(io.BytesIO(person_bytes)).convert("RGB")

        garment_types = request.garment_types or []
        for i, cloth_url in enumerate(request.garment_image_urls):
            cloth_bytes = requests.get(cloth_url, timeout=30).content
            cloth_image = Image.open(io.BytesIO(cloth_bytes)).convert("RGB")
            garment_type = garment_types[i] if i < len(garment_types) else None
            cloth_type = _cloth_type_for(garment_type, i)
            result_image = self._run_one(result_image, cloth_image, cloth_type, seed=42)

        buf = io.BytesIO()
        result_image.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")

        # NOTE: base64 data URI, same shortcut as the Stage A stub, not a
        # hosted URL -- flagged here per README/PRD: coordinate with the
        # backend before this goes live, since it's a variant on the literal
        # "result_image_url" contract (a data: URI still works directly as
        # an <img src> or can be decoded, but isn't an https:// URL).
        return {"result_image_url": f"data:image/png;base64,{encoded}"}
