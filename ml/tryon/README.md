# ml/tryon

Owns virtual try-on: compositing garment photos onto the user's photo.

Built in stages. **Stage B is deployed and live** as of 2026-08-02:
`https://sza556109--catvton-tryon-catvtonservice-tryon.modal.run`. Whether
`get_tryon_result()` actually calls it depends on whether
`TRYON_ENDPOINT_URL` is set in *your* environment -- unset, it still falls
back to the Stage A public-Space stub. See "Stages" below.

## Function signature to expose

```python
def get_tryon_result(
    person_image_url: str,
    garment_image_urls: list[str],
    garment_types: list[str] | None = None,
) -> dict:
    """
    Takes the request shape from /shared/contracts/tryon_api.schema.json
    and returns the response shape: { "result_image_url": str }
    """
```

Callable directly as a Python function from FastAPI:

```python
from ml.tryon.tryon import get_tryon_result

result = get_tryon_result(person_image_url, garment_image_urls)
```

This signature will **not change** across stages A/B -- only what happens
inside it does.

### `garment_types` (optional, not part of the published JSON contract)

Multiple garments are applied one at a time, each compositing onto the
previous result -- the underlying model only accepts one garment per call.
Each pass needs to know which body region to target: `upper`, `lower`, or
`overall` (for one-piece garments like dresses). Without type info, this
falls back to guessing by list position (`1st -> upper, 2nd -> lower, 3rd+
-> overall`) -- which silently mis-renders anything that isn't a plain
top+bottom pair (a dress passed as the 2nd item gets treated as pants).

Pass `garment_types` (same order as `garment_image_urls`, e.g.
`["dress"]` or `["shirt", "jeans"]`, using each wardrobe item's own `type`
field) and the real type picks the correct region instead. This is
**not** part of `/shared/contracts/tryon_api.schema.json` -- that schema
only carries image URLs -- so it's an additive, backward-compatible
parameter on this function and on the Modal endpoint's request body, not a
breaking contract change. Omit it and the old positional behavior applies
unchanged.

## Stages

- **Stage A (fallback default)** -- throwaway integration stub. Calls the
  public [`zhengchong/CatVTON`](https://huggingface.co/spaces/zhengchong/CatVTON)
  Space via `gradio_client`. Its only job was letting the backend integrate
  against the real contract immediately, before Stage B existed. **Not the
  deployment target** -- it depends on someone else's shared free Space,
  has no uptime guarantee, and is measurably slower/less reliable than the
  dedicated deployment. Still what `get_tryon_result()` uses if
  `TRYON_ENDPOINT_URL` is unset.
- **Stage B (deployed, live)** -- CatVTON on our own Modal app
  (`modal_app.py`), a persistent scale-to-zero endpoint on a T4 GPU:
  `https://sza556109--catvton-tryon-catvtonservice-tryon.modal.run`.
  Deployed 2026-08-02; see "Measured latency" below for real cold/warm
  numbers and "Known deploy gotchas" for two real bugs the first deploy
  attempt caught. Set `TRYON_ENDPOINT_URL` to the URL above (in `.env`) to
  have `get_tryon_result()` use it instead of the Stage A stub -- no other
  code changes needed.
- **Stage C (done)** -- 4 pre-rendered fallback results committed to
  `fallback_results/` for demo insurance if the live endpoint is down.
  See `FALLBACK.md` for how the backend can serve these.

## Setup

Dependencies (including `modal`, for Stage B deploys) live in the shared
`/requirements.txt` at the repo root -- see that file's comment for why:

```bash
python3 -m venv .venv       # from the repo root
source .venv/bin/activate
pip install -r requirements.txt

cd ml/tryon
cp .env.example .env   # defaults are fine for Stage A, no key needed
```

No API key is required for Stage A -- `zhengchong/CatVTON` is a public,
anonymous-access Space. (It does have shared GPU quota, see "Known
failure modes" below.)

## How it works (Stage A internals)

The Space exposes a Gradio `/submit_function` endpoint that takes one
person image + one garment image + a garment slot (`upper`/`lower`/
`overall`) and returns a composited result. Two non-obvious things this
wrapper handles:

1. **Multiple garments**: the contract allows `garment_image_urls` to be a
   list, but the Space only accepts one garment per call. We apply them
   sequentially -- each garment composites onto the previous result --
   targeting the region from `garment_types` when the caller provides it
   (see "`garment_types`" above), or falling back to a positional guess
   (`upper -> lower -> overall`) when it doesn't.
2. **Mandatory mask layer**: the Space's `app.py` does
   `person_image["layers"][0]` unconditionally, so calling its API with an
   empty `layers` list throws an `IndexError` deep inside the Space rather
   than a clean validation error. We work around this by generating a
   blank (all-zero) mask image the same size as the person photo and
   passing it as `layers[0]`, which makes the Space fall back to its own
   automasker instead of trying to use a manual mask.

The result comes back as a local temp file (the Space doesn't return a
hosted URL), so this stub base64-encodes it into a `data:` URI for
`result_image_url` rather than standing up image storage of its own.
That's a deliberate stub-only shortcut -- Stage B should return a real
hosted URL (or coordinate a base64 field with the backend if that's
simpler; see the Modal section once it exists).

## Known failure modes

- **Queue waits**: the Space is public and shared; calls can queue behind
  other users. `get_tryon_result()` enforces a wall-clock timeout
  (`TRYON_TIMEOUT_S` in `.env`, default 120s) and raises `RuntimeError`
  with a clear message on timeout rather than hanging.
- **GPU quota / rate limits**: anonymous users get limited GPU time on
  public Spaces. This surfaces as a Gradio `AppError`, which is caught and
  re-raised as `RuntimeError` with a distinguishing message.
- **Network errors**: caught and re-raised as `RuntimeError` too.

Callers should catch `RuntimeError` from this function and, for a live
demo, fall back to `fallback_results/` (see `FALLBACK.md`).

## Testing

```bash
.venv/bin/python -c "
from tryon import get_tryon_result
result = get_tryon_result(
    'https://huggingface.co/spaces/zhengchong/CatVTON/resolve/main/resource/demo/example/person/men/Simon_1.png',
    ['https://huggingface.co/spaces/zhengchong/CatVTON/resolve/main/resource/demo/example/condition/upper/21514384_52353349_1000.jpg'],
)
print(result['result_image_url'][:60])
"
```

## Measured latency (2026-08-01, Stage A, public Space, cold client)

| Call                                  | Latency |
|----------------------------------------|---------|
| Single garment, 30 inference steps      | ~15-23s |

This is end-to-end wall clock including HF's queue, not just inference --
it's shared infra, so latency varies run to run. This number is expected
to improve significantly under Stage B (dedicated Modal GPU, no shared
queue) -- see below for cold/warm numbers once deployed.

## Stage B: deploying CatVTON on Modal

`modal_app.py` deploys the core CatVTON pipeline (mask-based
`CatVTONPipeline` + `AutoMasker`, no Flux/Pix2Pix/mask-free variants --
this contract doesn't need them) as our own Modal app, mirroring the
model-loading path of the public Space (verified working there as of
2026-08-01) but on dedicated infra instead of shared/anonymous quota.

**Architecture:**
- A `modal.Volume` (`catvton-weights`) holds all model weights, populated
  once at image *build* time via `Image.run_function(...)` -- not on every
  cold start. This covers the SD-inpainting base model, its VAE, and
  CatVTON's own attention/DensePose/SCHP weights (all bundled in the
  `zhengchong/CatVTON` HF *model* repo, not the Space).
- `detectron2` + its DensePose project are built from source at image
  build time (`--no-build-isolation --no-deps`, matching the upstream
  Space's own approach) -- there's no prebuilt wheel that matches every
  torch/CUDA combo.
- CatVTON's `model/` package and root `utils.py` aren't published as a
  pip package, so they're vendored by cloning the Space's git repo into
  the image at build time.
- `@app.cls(..., gpu="T4", volumes=...)` with `@modal.enter()` loads the
  pipeline once per container (persists across warm requests), and
  `@modal.fastapi_endpoint(method="POST")` exposes the request/response
  contract directly.
- Scale-to-zero is Modal's default (`scaledown_window=120` in the code --
  idle 120s before the container shuts down) so idle time costs nothing on
  the Starter tier.
- `CatVTONPipeline(..., skip_safety_check=True)` -- the bundled SD safety
  checker (from `booksforcharlie/stable-diffusion-inpainting`) false-
  positives frequently on ordinary photos (bare arms/torso, certain poses),
  silently swapping the real result for a static NSFW placeholder image
  with no error surfaced. Disabled deliberately since this is a private
  dev/test deployment, not a public product -- **revisit before this is
  ever exposed beyond the team.**

**Deploying / redeploying:**

`modal` is already included in the shared venv (see Setup above) -- no
separate install step needed:

```bash
cd ml/tryon
modal setup           # first time only, if not already authenticated
modal deploy modal_app.py
```

The first deploy builds the image (installs torch/detectron2 from source,
clones CatVTON, downloads and bakes weights into the Volume) -- expect
this to take a while (detectron2's source build alone is not fast).
Subsequent deploys reuse cached image layers unless `modal_app.py` itself
changes, and never re-download weights (they're already in the Volume).

`modal deploy` prints the endpoint URL on success, of the form
`https://<workspace>--catvton-tryon-catvtonservice-tryon.modal.run`. Put
that in `ml/tryon/.env` as `TRYON_ENDPOINT_URL` -- `get_tryon_result()`
picks it up automatically and stops calling the Stage A stub, with no
other code changes needed.

**Contract note:** like the Stage A stub, this returns `result_image_url`
as a base64 `data:` URI rather than a hosted `https://` URL, since there's
no image storage set up. This works as a drop-in for anything that treats
`result_image_url` as an `<img src>`, but is a variant on a literal URL --
**confirm with whoever owns the backend before this goes live** that a
`data:` URI is acceptable, or coordinate a real hosted-URL / explicit
`base64` field change to the contract per the original brief.

**Measured latency (2026-08-02, T4, 30 inference steps, deployed and live):**

| Call | Latency |
|------|---------|
| Cold (first call after deploy) | 77.9s |
| Warm (immediately repeated, same container -- confirmed via `modal container list`) | 67-68s |

Cold and warm are close because model *loading* isn't the bottleneck here --
end-to-end compute (fetching both images, DensePose+SCHP automasking, then
30 diffusion steps on a T4) is. If latency needs to come down, the first
lever to pull is `TRYON_INFERENCE_STEPS` (env var, default 30, matching the
upstream Space's config) -- lowering it trades quality for speed. A faster
GPU (A10G/A100) would help more with the diffusion step itself but not the
automasker, and costs more per second.

**Note on the "cannot write mode RGBA as JPEG" bug seen on Stage A:**
Stage B's `_run_one()` calls the pipeline directly and returns its output;
it never builds the debug visualization grid (`vis_mask` + `image_grid`)
that the public Space's own `app.py` does before saving a `.jpg`. That's
where that bug lived, so Stage B should structurally avoid it, not just
"could be patched if it recurred."

### Known deploy gotchas already hit and fixed here

- **`ModuleNotFoundError: No module named 'av'`** -- `densepose`'s
  `data/video` module imports `av` (PyAV) even though we never touch video
  features. It's in the Space's own `requirements.txt`; easy to drop when
  trimming to the core mask-based pipeline. Now pinned in the image.
- **`transformers` silently disabling its PyTorch integration** -- with no
  version pin, `transformers` resolves to a version requiring
  `torch>=2.4`, which conflicts with `torch==2.1.2` (pinned for detectron2
  compatibility) and breaks `CLIPImageProcessor`/`StableDiffusionSafetyChecker`
  at import time with no obvious error pointing at the real cause. Now
  pinned to `transformers==4.46.3`.
- **Long cold starts trigger a `303` polling redirect, not a hang.** Modal's
  web endpoint gateway has a synchronous response window; a request that
  outlives it gets a `303` to a polling URL with an attempt token instead
  of just hanging. `requests` (used by `tryon.py`) follows this
  automatically and eventually resolves to a real terminal status --
  verified this by watching one resolve after ~62 minutes to a `408` against
  a since-fixed broken deploy. No special handling was needed in our code,
  but if you're testing with raw `curl`, add `-L` or you'll only see the
  first `303`.
