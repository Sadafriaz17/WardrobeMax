"""
tag_image.py — Clothing photo auto-tagging for WardrobeMax.

Owner: ml-tagging branch.

Public API (this is the only thing the backend team needs to import):

    from tag_image import tag_image
    tags = tag_image("path/to/photo.jpg")
    # -> {"type": "t-shirt", "color": "blue", "formality": "casual", "season": "summer"}

Design
------
1. Primary path: Groq API (Qwen3.6-27B, the only vision-capable model
   currently exposed on this Groq account -- Groq doesn't offer a smaller
   image-input model at the moment). We ask it to
   return ONLY a JSON object and additionally force JSON output via
   response_format={"type": "json_object"} so we don't have to fight
   markdown code fences.
2. Fallback path: a local Ollama vision model (default: "moondream", also
   works with "qwen2-vl") used automatically if Groq raises an error
   (rate limit, network issue, missing/invalid API key, etc). Same prompt,
   same output contract.
3. Every raw model response is validated against the allowed value sets
   below. Anything the model returns that isn't in the allowed set gets
   coerced to the schema's "unknown" fallback value instead of silently
   passing bad data to the backend.

This function does NOT set `id` or `image_url` — per
/shared/contracts/wardrobe_item.schema.json those are filled in by the
backend after this function returns.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import requests
from dotenv import load_dotenv

load_dotenv()

# ---------------------------------------------------------------------------
# Allowed value sets
# ---------------------------------------------------------------------------
# These MUST stay in sync with /shared/contracts/wardrobe_item.schema.json.
# If you change these, you are changing the shared contract — per the repo's
# collaboration rule, that needs to be discussed with the whole team first
# and updated on `main` by one person, not edited unilaterally on this branch.
#
# The lists below are this branch's working assumption of what the schema
# enums look like. Swap them out for the real enum values from
# /shared/contracts/wardrobe_item.schema.json as soon as you've confirmed
# them with the team — everything else in this file (prompting, validation,
# fallback logic) works unchanged regardless of the exact strings used.

ALLOWED_TYPES = [
    "t-shirt", "shirt", "blouse", "sweater", "hoodie",
    "jacket", "coat", "dress", "skirt", "pants", "jeans",
    "shorts", "suit", "shoes", "sandals", "boots",
    "hat", "scarf", "bag", "accessory",
]

ALLOWED_COLORS = [
    "black", "white", "gray", "red", "orange", "yellow",
    "green", "blue", "navy", "purple", "pink", "brown",
    "beige", "multicolor",
]

ALLOWED_FORMALITY = ["casual", "semi-formal", "formal"]

ALLOWED_SEASON = ["spring", "summer", "fall", "winter", "all-season"]

UNKNOWN = "unknown"

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

GROQ_API_KEY = os.environ.get("GROQ_API_KEY")
GROQ_VISION_MODEL = os.environ.get("GROQ_VISION_MODEL", "qwen/qwen3.6-27b")

OLLAMA_HOST = os.environ.get("OLLAMA_HOST", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_VISION_MODEL", "moondream")

_PROMPT = f"""You are a clothing-tagging system for a digital wardrobe app.

Look at the clothing item in the image and classify it. Respond with ONLY a
single JSON object (no markdown, no explanation, no code fences) with
exactly these four keys:

- "type": one of {ALLOWED_TYPES}
- "color": the single most dominant color, one of {ALLOWED_COLORS}
- "formality": one of {ALLOWED_FORMALITY}
- "season": the season this item is most suited for, one of {ALLOWED_SEASON}

If the image does not clearly show a single clothing item, make your best
guess using only the allowed values above. Do not invent new values. Do not
add any keys besides type, color, formality, season.
"""


# ---------------------------------------------------------------------------
# Image loading helpers
# ---------------------------------------------------------------------------

def _is_url(image_path_or_url: str) -> bool:
    parsed = urlparse(image_path_or_url)
    return parsed.scheme in ("http", "https")


def _load_image_bytes(image_path_or_url: str) -> tuple[bytes, str]:
    """Returns (raw_bytes, mime_type) for a local path or a remote URL."""
    if _is_url(image_path_or_url):
        resp = requests.get(image_path_or_url, timeout=15)
        resp.raise_for_status()
        mime_type = resp.headers.get("Content-Type", "").split(";")[0].strip()
        if not mime_type or not mime_type.startswith("image/"):
            mime_type = mimetypes.guess_type(image_path_or_url)[0] or "image/jpeg"
        return resp.content, mime_type

    path = Path(image_path_or_url)
    if not path.exists():
        raise FileNotFoundError(f"Image not found: {image_path_or_url}")
    mime_type = mimetypes.guess_type(str(path))[0] or "image/jpeg"
    return path.read_bytes(), mime_type


# ---------------------------------------------------------------------------
# JSON parsing / validation
# ---------------------------------------------------------------------------

def _extract_json(raw_text: str) -> dict:
    """Models sometimes wrap JSON in ```json fences even when told not to.
    Strip those defensively before parsing."""
    text = raw_text.strip()
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        raise ValueError(f"No JSON object found in model output: {raw_text!r}")
    return json.loads(match.group(0))


def _validate_and_coerce(raw: dict) -> dict:
    """Snap any out-of-set value to UNKNOWN rather than letting bad data
    reach the backend / MySQL row."""

    def pick(key: str, allowed: list[str]) -> str:
        value = str(raw.get(key, "")).strip().lower()
        return value if value in allowed else UNKNOWN

    return {
        "type": pick("type", ALLOWED_TYPES),
        "color": pick("color", ALLOWED_COLORS),
        "formality": pick("formality", ALLOWED_FORMALITY),
        "season": pick("season", ALLOWED_SEASON),
    }


# ---------------------------------------------------------------------------
# Groq path (primary)
# ---------------------------------------------------------------------------

def _tag_with_groq(image_bytes: bytes, mime_type: str) -> dict:
    if not GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY is not set")

    from groq import Groq

    client = Groq(api_key=GROQ_API_KEY)
    b64_image = base64.b64encode(image_bytes).decode("utf-8")
    response = client.chat.completions.create(
        model=GROQ_VISION_MODEL,
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": _PROMPT},
                    {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64_image}"}},
                ],
            }
        ],
        temperature=0.1,
        response_format={"type": "json_object"},
    )
    return _extract_json(response.choices[0].message.content)


# ---------------------------------------------------------------------------
# Ollama path (fallback, local, free, no rate limit)
# ---------------------------------------------------------------------------

def _tag_with_ollama(image_bytes: bytes) -> dict:
    """Uses Ollama's local HTTP API directly (no extra client dependency
    beyond `requests`, which we already need for URL images). Requires
    `ollama serve` running locally and the model pulled, e.g.:
        ollama pull moondream
    """
    b64_image = base64.b64encode(image_bytes).decode("utf-8")
    resp = requests.post(
        f"{OLLAMA_HOST}/api/generate",
        json={
            "model": OLLAMA_MODEL,
            "prompt": _PROMPT,
            "images": [b64_image],
            "stream": False,
            "format": "json",
        },
        timeout=60,
    )
    resp.raise_for_status()
    data = resp.json()
    return _extract_json(data["response"])


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def tag_image(image_path_or_url: str) -> dict:
    """Tag a single clothing item image.

    Args:
        image_path_or_url: local filesystem path OR an http(s) URL to the
            clothing photo.

    Returns:
        dict with exactly these keys: "type", "color", "formality", "season".
        Every value is one of the allowed values defined at the top of this
        file, or "unknown" if neither model could produce a confident,
        in-set answer. `id` and `image_url` are intentionally NOT included —
        the backend fills those in.

    Raises:
        FileNotFoundError: if a local path is given and doesn't exist.
        RuntimeError: if BOTH the Gemini and Ollama paths fail (e.g. no
            Gemini key configured AND Ollama isn't running locally).
    """
    image_bytes, mime_type = _load_image_bytes(image_path_or_url)

    groq_error: Optional[Exception] = None
    try:
        raw = _tag_with_groq(image_bytes, mime_type)
        return _validate_and_coerce(raw)
    except Exception as exc:  # noqa: BLE001 - intentionally broad, see fallback below
        groq_error = exc

    try:
        raw = _tag_with_ollama(image_bytes)
        return _validate_and_coerce(raw)
    except Exception as ollama_error:  # noqa: BLE001
        raise RuntimeError(
            "Both tagging paths failed.\n"
            f"  Groq error: {groq_error}\n"
            f"  Ollama error: {ollama_error}\n"
            "Check GROQ_API_KEY in .env, or make sure `ollama serve` is "
            "running with the model in OLLAMA_VISION_MODEL pulled."
        ) from ollama_error


if __name__ == "__main__":
    # Quick manual smoke test: `python tag_image.py path/to/photo.jpg`
    import sys

    if len(sys.argv) != 2:
        print("Usage: python tag_image.py <image_path_or_url>")
        sys.exit(1)

    result = tag_image(sys.argv[1])
    print(json.dumps(result, indent=2))