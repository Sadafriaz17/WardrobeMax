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
- **Auth**: the endpoint requires an `X-API-Key` header, checked against
  the `catvton-api-key` Modal Secret (`TRYON_API_KEY`) before any image
  fetch or inference runs -- a bad/missing key gets a fast 401, not a
  wasted GPU-second. `tryon.py`'s Stage B caller reads the matching value
  from `TRYON_API_KEY` in `.env`. Added after finding real unattributed
  traffic on the previously-open endpoint -- see "Known deploy gotchas."
- **Timing instrumentation**: every request logs timestamped phase
  durations (`[TIMING] ...` lines, greppable via `modal app logs
  catvton-tryon`) -- container start → model ready, request received →
  inference start → per-garment done → response ready, each tagged with a
  short request id so concurrent requests on the same container don't get
  their timelines confused with each other.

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

**Also required now**: the endpoint checks an `X-API-Key` header against
the `catvton-api-key` Modal Secret. If that Secret doesn't exist yet:
```bash
modal secret create catvton-api-key TRYON_API_KEY=<some-random-value>
```
Put the same value in `ml/tryon/.env` as `TRYON_API_KEY` -- `tryon.py`
attaches it to every Stage B request automatically. Without it, calls fail
with a clear 401-specific `RuntimeError`, not a silent/confusing failure.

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
- **The endpoint had no auth for its first two days deployed, and that was
  a real problem, not just a theoretical one.** While instrumenting and
  cold-start testing on 2026-08-04, `modal app logs` showed 14 total
  `POST /` invocations in the visible tail against only 3 requests we'd
  actually sent -- including a 2-garment request neither of our test
  scripts sent, arriving concurrently with our own test window. Most
  likely explanation: a teammate hit the same public, unauthenticated URL
  independently (plausible -- nothing was stopping them, and multi-garment
  durations in the log match normal outfit testing). Investigated entirely
  via existing logs (`modal app logs catvton-tryon --tail 1000`, filtering
  both `[TIMING]` lines and the gateway's own `POST / -> ...` lines) --
  **no new test requests were sent to reach this conclusion**, deliberately,
  since every request costs real T4 time regardless of who's debugging.
  Fixed by requiring `X-API-Key` (see "Auth" above) rather than left open.

## Cold-start optimization (2026-08-04)

Started from a report of "2-3 minute" real-world requests, assumed to be
cold-start-dominated. Instrumented first (`[TIMING]` phase logs, every
line request-id-tagged) rather than guessing, which changed the whole
diagnosis:

**Finding: cold start was never the dominant cost.** Baseline measurement
(single garment, 30 steps): container boot -> model ready ~17s, but
per-garment inference ~55-60s regardless of cold or warm. A realistic
2-garment outfit (~110-120s of sequential inference, see "Sequential vs.
parallelizable" note below) plus ~17-30s cold start lines up with the "2-3
minutes" report far better than cold start alone does -- so cold-start
work was reprioritized *behind* the step-count test (see "Inference
speed" below), which attacks the actual dominant cost.

**What was fixed here anyway** (real, just not the main lever):

1. **Memory snapshots** -- `@modal.enter()` split into `load_cpu`
   (`snap=True`: env setup + heavy imports -- torch/diffusers/detectron2/
   densepose/CatVTON's vendored `model/` package -- all CUDA-independent)
   and `load_gpu` (`snap=False`: constructs `CatVTONPipeline`/
   `AutoMasker` with `device="cuda"`, unchanged from before). Verified
   working via two real tests, not assumed:
   - First post-deploy cold start: creates the snapshot, imports ran
     normally (~11.65s).
   - Second cold start (container explicitly stopped via `modal container
     stop`, forcing a real fresh boot): Modal's own log literally says
     **"Restoring Function from memory snapshot"**, and `load_cpu`'s
     phase logs (`load_cpu_start`/`heavy_imports_done`) **never appear at
     all** for this request -- direct proof the ~7-12s imports phase is
     being skipped, not just theoretically eligible to be.
   - **Honest caveat**: end-to-end wall clock for that one restored cold
     start (101.25s) was not lower than the pre-snapshot baseline
     (90.07s). One data point each, and per-garment inference variance
     (55-60s+) plus container-scheduling time before Python even starts
     (not something a memory snapshot touches) both swamp the ~7-12s
     saved on imports. The mechanism is proven and real; its effect on
     total request time is small next to inference, exactly as
     reprioritized going in. Don't cite the wall-clock numbers above as a
     net improvement -- cite the "imports skipped" log evidence instead,
     that part is solid.
   - **Also discovered via this test**: `_T_CONTAINER_START` (and any
     `since_container_start`-style duration derived from it) is
     meaningless on a snapshot-restored container -- that module-level
     line doesn't re-run on restore, so it's comparing against a frozen
     timestamp from whenever the snapshot was created. Documented in the
     code and left in (per-phase `duration=` fields aren't affected,
     those stay accurate) rather than silently producing wrong-looking
     numbers.
2. **`scaledown_window` 120s -> 600s** -- consecutive requests in a
   testing/demo session now more reliably hit a warm container.
   `min_containers=1` is available as a commented one-line toggle for a
   demo hour, default 0 (see the `@app.cls` decorator) -- never committed
   as 1, since that bills continuously.
3. **`GET /health`** -- warmup ping on the same class (shares the loaded
   model), same `X-API-Key` gate as `tryon()`, no inference. Hit it ~5 min
   before a demo to force the cold-boot cost onto a free call instead of
   someone's first real try-on. One quirk observed once: the very first
   request to a URL seconds after `modal deploy` returned a Modal gateway
   500 ("Server has lost track of input"), not a clean 401 -- retried
   immediately after and got the expected 401 cleanly. Looked like
   deploy-propagation timing, not an auth-logic bug (confirmed by the
   retry); if it recurs, a demo warmup ping a few minutes ahead covers it
   either way.

## Inference speed: step-count test (2026-08-04)

Per-garment inference (~55-60s, see "Cold-start optimization" below) turned
out to be the dominant cost, not cold start -- so this was tested first.
Same person photo + same single garment for all three runs (fixed inputs,
`TRYON_INFERENCE_STEPS` swapped via the `catvton-tuning` Modal Secret + a
redeploy between each, no code changes), `GUIDANCE_SCALE`/resolution left
untouched. Outputs saved to `step_test/` for visual comparison.

| Steps | Inference time | Output | Quality note |
|-------|----------------|--------|---------------|
| 30 (baseline) | 59.25s | `step_test/steps_30.png` | Clean. |
| 20 | 50.43s | `step_test/steps_20.png` | Clean, no visible difference from 30 to the eye. |
| 15 | 44.55s | `step_test/steps_15.png` | Clean, no visible difference from 30 to the eye. |

**No decision made here** -- these are the raw findings for the project
owner to review and choose from directly (see the three images).

**Caveat, not buried**: this test used an easy, frontal, arms-at-sides
pose -- the same class of pose that already worked fine at 30 steps before
today. It does not stress-test the harder case from the earlier ghosting
diagnosis (raised arm / self-occlusion), where step count plausibly
matters more. "15 looks clean here" should not be read as "15 is safe in
general" -- if a lower step count is adopted, it's worth spot-checking
against a harder pose too before treating it as final.

## Security

- **`X-API-Key` protects the expensive path, not the boot itself.** The key
  check runs inside `tryon()`, which only executes after `@modal.enter()`'s
  `load()` has already run on a cold container -- so an unauthorized/junk
  request against a cold (scaled-to-zero) container still costs ~20s of
  container boot + weight loading before it gets rejected. It does *not*
  reach GPU inference (the 55-60s/garment cost is fully gated), so the
  actual expensive path is protected -- this is a known, accepted,
  documented limitation, not an oversight. Closing it fully would mean
  auth at a gateway in front of Modal (not built -- the residual cost is a
  few cents of wasted container time at most, not worth the added
  infrastructure for this project).
- No rate limiting beyond Modal's own container concurrency/scaling
  behavior -- a determined bad actor with the key could still run up GPU
  cost by sending many requests. Out of scope for a class project's
  private dev deployment; revisit before ever exposing this beyond the
  team.
