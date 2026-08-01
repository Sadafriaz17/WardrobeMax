# Try-on fallback results (demo insurance)

`fallback_results/` has 4 pre-rendered try-on results, generated via the
Stage A stub against the public CatVTON Space on 2026-08-01, using person
and garment photos from that Space's own public example gallery. If the
live try-on path (Stage A stub or Stage B Modal endpoint, whichever is
active -- see `README.md`) is down, rate-limited, or too slow during a
demo, the backend can serve one of these instead of a live result.

## Files

| File                          | Person                | Garment                          | Generation latency |
|--------------------------------|------------------------|------------------------------------|---------------------|
| `men_simon_cardigan.webp`       | men/Simon_1            | upper: grey cardigan                | 20.8s |
| `men_yifeng_shirt.webp`         | men/Yifeng_0            | upper: sleeveless graphic top       | 18.4s |
| `women_model3_dress.webp`       | women/1-model_3          | overall: floral halter top          | 18.6s |
| `women_model8_top.webp`         | women/model_8             | upper: brown jersey top             | 18.0s |

Full source URLs and regeneration parameters are in `manifest.json`
(one entry per file, same shape as what was passed to
`get_tryon_result()`).

## How the backend can serve these on a live-endpoint failure

`get_tryon_result()` (in `tryon.py`) raises `RuntimeError` with a
distinguishing message on timeout, queue/rate-limit, or network errors --
whichever stage is active. The integration pattern:

```python
from ml.tryon.tryon import get_tryon_result

FALLBACK_DIR = Path("ml/tryon/fallback_results")
FALLBACK_FILES = ["men_simon_cardigan.webp", "men_yifeng_shirt.webp",
                   "women_model3_dress.webp", "women_model8_top.webp"]

try:
    result = get_tryon_result(person_image_url, garment_image_urls)
except RuntimeError:
    # live path failed -- serve a canned result so the demo doesn't stall
    import base64, random
    chosen = random.choice(FALLBACK_FILES)
    data = (FALLBACK_DIR / chosen).read_bytes()
    result = {"result_image_url": f"data:image/webp;base64,{base64.b64encode(data).decode()}"}
```

These are demo placeholders, not personalized to any real request -- they
don't reflect the actual `person_image_url` / `garment_image_urls` passed
in, only whatever was requested here happens to look reasonable as a
"the try-on feature works" fallback. Pick whichever file's person/garment
combination looks least mismatched for the demo script, or randomize if
it doesn't matter.

## Regenerating

```bash
cd ml/tryon
.venv/bin/pip install -r requirements.txt
.venv/bin/python -c "
from tryon import get_tryon_result
# ... see manifest.json for the exact URLs used per file
"
```

Regenerate via the Stage A stub (current default) or against the Stage B
Modal endpoint once deployed (set `TRYON_ENDPOINT_URL` first) -- either
way `get_tryon_result()`'s output shape is identical.
