# ml/chatbot

Owns the occasion-aware outfit recommendation chatbot.

## Function signature to expose

```python
def recommend_outfit(
    occasion: str,
    wardrobe: list[dict],
    style_preference: str | None = None,
) -> dict:
    """
    Takes the occasion string and the current wardrobe (list of items
    matching /shared/contracts/wardrobe_item.schema.json) and returns a
    recommendation matching /shared/contracts/chatbot_response.schema.json:
    {
      "occasion": str,
      "outfit": {"top": str | None, "bottom": str | None,
                 "shoes": str | None, "accessory": str | None},
      "reasoning": str
    }
    """
```

`outfit` values are wardrobe item ids (or `null`). This function does **not**
touch the database or any live wardrobe store — the backend is responsible
for fetching the current wardrobe and passing it in as `wardrobe`. Callable
directly as a Python function (no HTTP server needed) from FastAPI:

```python
from ml.chatbot.chatbot import recommend_outfit

result = recommend_outfit(occasion, wardrobe_items, style_preference="feminine")
```

### `style_preference` and one-piece garments (dresses)

`style_preference` is optional -- one of `"feminine"`, `"masculine"`,
`"no_preference"`, or omitted (same as `"no_preference"`). It's a soft hint
used to weigh a one-piece garment (dress/jumpsuit) against separates
(top + bottom), **not a hard rule**: explicit cues in the occasion text
itself (e.g. "I want to wear a dress tonight") always win over it. Whether
a dress is picked at all still depends on it actually existing in the
wardrobe and fitting the occasion -- this never invents a dress that isn't
there.

The contract's `outfit` shape has no dedicated slot for a one-piece
garment. When one is chosen, its id goes in `top` with `bottom` left
`null`, and `reasoning` says so explicitly (e.g. "a full dress, so no
separate bottom is needed") -- callers that need to distinguish "a top" from
"a full dress" should check the picked item's own `type` field (already
available since it's from the caller's wardrobe list), not infer it from
which slot it landed in.

Backed by the **Groq API** (free tier), model `openai/gpt-oss-20b`, using
Groq's strict `json_schema` structured output (constrained decoding) so the
model is constrained to the response shape -- `gpt-oss-20b`/`gpt-oss-120b`
are currently the only models on Groq supporting strict mode, see
[Groq's structured outputs docs](https://console.groq.com/docs/structured-outputs).
A guardrail in `recommend_outfit()` still nulls out any item id the model
returns that isn't actually present in the wardrobe passed in — the model
is untrusted for id correctness even with structured output.

## Setup

Dependencies live in the shared `/requirements.txt` at the repo root (see
that file's comment for why) -- from the repo root:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cd ml/chatbot
cp .env.example .env   # then paste your key into .env
```

### Getting a Groq API key

1. Go to https://console.groq.com/keys
2. Click "Create API Key" (free tier, no card required)
3. Put it in `ml/chatbot/.env` as `GROQ_API_KEY=...` (never commit this
   file — it's gitignored at the repo root)

Optional: override the model via `GROQ_MODEL` in `.env` (defaults to
`openai/gpt-oss-20b`) -- if you change it, confirm the new model still
supports strict `json_schema` mode or `recommend_outfit()` will error.

## Testing

With the shared venv activated (see Setup above):

```bash
python test_recommend.py
```

Runs `recommend_outfit()` against `/shared/mock-data/mock_wardrobe.json`
across four occasions (formal, casual, weather-specific, and a mixed
formal+seasonal case) and writes full output + per-call latency to
`test_output.json`.

## Measured latency (2026-08-03, openai/gpt-oss-20b via Groq, free tier)

| Occasion                 | Latency |
|---------------------------|---------|
| job interview              | 1.11s   |
| casual weekend brunch       | 2.69s   |
| beach day in summer         | 1.27s   |
| winter dinner party         | 3.80s   |

Faster and more variable than the previous Gemini setup (~4s flat) --
consistent with Groq's inference speed, though a wider spread call-to-call.
No caching or streaming — each call is a single blocking
`chat.completions.create` request.

## Known limitation

The wardrobe contract only has four outfit slots (top/bottom/shoes/
accessory), but items can be outerwear (e.g. a blazer). In practice the
model sometimes places an outerwear item into the `accessory` slot when
it's the best fit for formality (see `test_output.json`, "job interview"
and "winter dinner party" — `item_003`, a blazer, ends up as `accessory`).
This is a reasonable use of the available slot, not a bug, but flagging it
in case the schema grows a dedicated `outerwear` slot later.
