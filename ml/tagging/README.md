# /ml/tagging — Clothing photo auto-tagging + background removal

Owner: ml-tagging branch. Do not edit outside this folder.

Given a photo of a single clothing item, `tag_image()` returns the four
descriptive tags the backend needs to fill out a `WardrobeItem` row per
`/shared/contracts/wardrobe_item.schema.json` (`id` and `image_url` are the
backend's responsibility, not this function's).

This folder also has `remove_background()` (see
`remove_background.py`) — strips the background from the uploaded photo
before it's tagged/stored, so wardrobe items look like isolated product
shots instead of raw phone photos, and so what gets fed to `ml/tryon` as
the garment image is closer to what CatVTON was actually trained on.

## Function signature

```python
from tag_image import tag_image

tags = tag_image("path/to/photo.jpg")
# or a URL:
tags = tag_image("https://example.com/photo.jpg")

# tags == {"type": "t-shirt", "color": "blue", "formality": "casual", "season": "summer"}
```

- Input: a single string, either a local file path or an `http(s)` URL.
- Output: a `dict` with exactly four keys — `type`, `color`, `formality`,
  `season` — each a string from the allowed value sets below (never a new
  or invented value).
- Raises `FileNotFoundError` for a bad local path, and `RuntimeError` only
  if **both** the Gemini and Ollama paths fail.

No CLI wrapper, no extra setup needed on the backend side — just `import`
it and call it.

## How it works

1. **Primary: Gemini API** (free tier, vision-capable, model configurable
   via `GEMINI_MODEL`, defaults to `gemini-flash-latest`). The image + a
   prompt describing the exact allowed values are sent to Gemini, which is
   asked to return JSON only (both via prompt instructions and Gemini's
   `response_mime_type="application/json"` setting).
2. **Fallback: local Ollama vision model** (default `moondream`, also
   works with `qwen2-vl` — just set `OLLAMA_VISION_MODEL`). This kicks in
   automatically if Gemini raises *any* error — rate limit, network issue,
   missing key, etc. — so a demo doesn't die mid-presentation because the
   free-tier quota got hit. Same prompt, same output contract.
3. Whatever comes back from either model is validated against the allowed
   value lists. Anything outside the allowed set (including case
   mismatches, near-misses, or hallucinated categories) is coerced to
   `"unknown"` rather than passed through — the backend/DB never sees an
   out-of-schema value.

## Allowed value sets

These are defined in `tag_image.py` and are this branch's current working
assumption of what `/shared/contracts/wardrobe_item.schema.json` expects.
**They have not been confirmed against the real shared contract yet** —
per the repo's collaboration rule, if they need to change to match the
actual schema enums, that's a conversation with the whole team, not a
solo edit to `/shared/contracts`. Once confirmed, only the lists in
`tag_image.py` need updating — nothing else in the tagging logic changes.

| Field | Allowed values |
|---|---|
| `type` | t-shirt, shirt, blouse, sweater, hoodie, jacket, coat, dress, skirt, pants, jeans, shorts, suit, shoes, sandals, boots, hat, scarf, bag, accessory |
| `color` | black, white, gray, red, orange, yellow, green, blue, navy, purple, pink, brown, beige, multicolor |
| `formality` | casual, semi-formal, formal |
| `season` | spring, summer, fall, winter, all-season |

Any field the model can't confidently place in its allowed set comes back
as `"unknown"`.

## Background removal (`remove_background`)

```python
from remove_background import remove_background

cutout_bytes = remove_background(image_bytes)  # -> PNG bytes, transparent bg
```

- Input: raw image bytes (any format Pillow/rembg can decode).
- Output: PNG bytes, same dimensions, background stripped to transparent.
- Never raises — if the cutout itself fails for any reason, falls back to
  the original image re-encoded as PNG, since this is a quality step and
  shouldn't block an otherwise-good upload.
- Runs locally via [rembg](https://github.com/danielgatis/rembg) (U^2-Net),
  no API key needed, same "own the model locally" posture as the Ollama
  tagging fallback below. Installed as `rembg[cpu]` — plain `rembg` does
  *not* pull in `onnxruntime` (it's an extra, not a hard dependency) and
  will fail at call time without it. **First call in a fresh environment
  downloads ~176MB of model weights** from GitHub releases (cached under
  `~/.u2net` after that) — expect the first upload after a fresh
  `pip install` to be slower than usual.
- Cutout only — doesn't touch wrinkle/fold texture on the garment itself.
  A bilateral-filter smoothing pass was tried and reverted (didn't
  meaningfully improve real photos, and any generative "flatten this
  shirt" alternative carries the same distortion risk seen in try-on
  below) — the real fix for a flat/pressed look is the source photo.

## Setup

1. **Get a free Gemini API key**: go to
   [aistudio.google.com/apikey](https://aistudio.google.com/apikey), sign
   in with a Google account, and click "Create API key". No card required
   for the free tier.
2. Install dependencies -- these live in the shared `/requirements.txt` at
   the repo root (see that file's comment for why), not a local one:
   ```bash
   python3 -m venv .venv       # from the repo root
   source .venv/bin/activate
   pip install -r requirements.txt
   cd ml/tagging
   ```
3. Copy the env template and paste in your key:
   ```bash
   cp .env.example .env
   # edit .env, set GEMINI_API_KEY=...
   ```
4. *(Optional, for the fallback path)* Install [Ollama](https://ollama.com),
   then pull a vision model:
   ```bash
   ollama pull moondream
   ```
   You don't need this to use the primary Gemini path — it only matters if
   you want the rate-limit fallback to actually work locally.

## Running the test script

1. Create a `samples/` folder inside `ml/tagging/` and drop in 8-10 varied
   clothing photos — different types, colors, and lighting conditions.
   `test_tagging.py` prints a checklist of good coverage if the folder is
   empty or missing.
2. Run:
   ```bash
   python test_tagging.py
   ```
3. It prints a results table (type/color/formality/season per image, plus
   timing) and a summary — including how many fields came back
   `"unknown"`, which is your signal for where the prompt or allowed-value
   lists might need tuning before handoff.

## Known limitations / next steps

- Only handles one clothing item per photo — a photo with multiple items
  will get tagged as whatever the model focuses on first.
- `"unknown"` is a valid output value; the backend/frontend should decide
  how to display or handle it (e.g. prompt the user to manually tag).
- The allowed value lists are a working draft — confirm against
  `/shared/contracts/wardrobe_item.schema.json` and update as a team.