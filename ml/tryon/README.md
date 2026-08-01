# ml/tryon

Owns virtual try-on: compositing garment photos onto the user's photo.

Built in stages. **Current active stage: A (public Space stub).**
`TRYON_ENDPOINT_URL` is unset, so `get_tryon_result()` is calling the
public Hugging Face Space directly. Stage B's deployment code
(`modal_app.py`) is written and ready but **has not been deployed** --
nobody has run `modal deploy` yet, so there is no live Modal endpoint to
point at. See "Stages" below for what changes as this progresses.

## Function signature to expose

```python
def get_tryon_result(person_image_url: str, garment_image_urls: list[str]) -> dict:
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

## Stages

- **Stage A (current)** -- throwaway integration stub. Calls the public
  [`zhengchong/CatVTON`](https://huggingface.co/spaces/zhengchong/CatVTON)
  Space via `gradio_client`. Its only job is letting the backend integrate
  against the real contract immediately. **Not the deployment target** --
  it depends on someone else's shared free Space, has no uptime guarantee,
  and is measurably slower/less reliable than a dedicated deployment.
- **Stage B (code ready, not deployed)** -- CatVTON deployed as our own
  Modal app (`modal_app.py`) with a persistent, scale-to-zero web endpoint
  on a T4 GPU. Code is written and validated to build correctly against
  the real `modal` SDK (see "Deploying" below), but `modal deploy` hasn't
  been run yet -- there is no live endpoint. `get_tryon_result()` already
  has the dispatch logic to call it once `TRYON_ENDPOINT_URL` is set.
- **Stage C (done)** -- 4 pre-rendered fallback results committed to
  `fallback_results/` for demo insurance if the live endpoint is down.
  See `FALLBACK.md` for how the backend can serve these.

## Setup

```bash
cd ml/tryon
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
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
   assuming slot order `upper -> lower -> overall` (the contract doesn't
   carry garment type, so this is a heuristic, documented here for whoever
   integrates next).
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

**Deploying / redeploying:**

```bash
cd ml/tryon
.venv/bin/pip install -r requirements.txt   # includes `modal`
modal setup                                  # first time only, if not already authenticated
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

**Cold-start / warm latency:** not yet measured -- this requires an actual
`modal deploy`, which hasn't been run (see top of this file). Once
deployed, measure with:

```bash
# cold (first call after idle, or right after deploy)
time curl -X POST "$TRYON_ENDPOINT_URL" -H 'Content-Type: application/json' \
  -d '{"person_image_url": "...", "garment_image_urls": ["..."]}'
# warm (immediately repeat the same call)
time curl -X POST "$TRYON_ENDPOINT_URL" -H 'Content-Type: application/json' \
  -d '{"person_image_url": "...", "garment_image_urls": ["..."]}'
```

and record both numbers here.
