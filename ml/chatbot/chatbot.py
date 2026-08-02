"""Occasion-aware outfit recommendation, backed by the Gemini API.

Exposes a single function, recommend_outfit(), for the backend to call
directly (in-process) or wrap in an HTTP endpoint. This module never touches
the database -- the caller fetches the wardrobe and passes it in.
"""

import json
import os
from typing import Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types
from pydantic import BaseModel

load_dotenv()

DEFAULT_MODEL = "gemini-2.5-flash"

_BASE_SYSTEM_INSTRUCTION = (
    "You are a wardrobe stylist. Given an occasion and a JSON list of the "
    "user's wardrobe items (each with id, type, color, formality, season), "
    "pick one item id per outfit slot (top, bottom, shoes, accessory) that "
    "best fits the occasion. You may only use ids that appear in the "
    "provided wardrobe -- never invent an id. If no wardrobe item suits a "
    "slot, set that slot to null. Give a short one- or two-sentence reason "
    "for the combination.\n\n"
    "The outfit schema has no separate slot for a one-piece garment (dress, "
    "jumpsuit, romper): if you choose one, put its id in 'top' and leave "
    "'bottom' null, and say so explicitly in your reasoning (e.g. \"a full "
    "dress, so no separate bottom needed\")."
)

_OCCASION_OVERRIDE_NOTE = (
    " This is a background preference, not a rule -- if the occasion text "
    "itself explicitly asks for something else (e.g. \"I want to wear a "
    "dress tonight\" or \"just a shirt and jeans\"), honor that instead."
)

_STYLE_PREFERENCE_HINTS = {
    "feminine": (
        "The user's stated style preference is feminine. If the wardrobe "
        "has a dress or similar one-piece garment that suits the occasion, "
        "prefer it over separates -- but only if it genuinely fits the "
        "occasion and is actually available; don't force a dress that "
        "doesn't suit a formal/cold/active occasion, and never invent one "
        "that isn't in the wardrobe." + _OCCASION_OVERRIDE_NOTE
    ),
    "masculine": (
        "The user's stated style preference is masculine. Prefer separates "
        "(a top + bottom, e.g. shirt with trousers/jeans) over a one-piece "
        "garment like a dress, even if one is available in the wardrobe."
        + _OCCASION_OVERRIDE_NOTE
    ),
    "no_preference": (
        "The user hasn't stated a style preference. Decide between a "
        "one-piece garment (dress/jumpsuit) and separates based on what's "
        "actually in the wardrobe and what the occasion calls for -- and "
        "give real weight to anything the occasion text itself implies "
        "(e.g. \"I want to wear a dress tonight\" should be honored "
        "directly, regardless of any style preference)."
    ),
}


class _Outfit(BaseModel):
    top: Optional[str] = None
    bottom: Optional[str] = None
    shoes: Optional[str] = None
    accessory: Optional[str] = None


class _ChatbotResponse(BaseModel):
    occasion: str
    outfit: _Outfit
    reasoning: str


def _client() -> genai.Client:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Get a free-tier key at "
            "https://aistudio.google.com/apikey and put it in "
            "ml/chatbot/.env (see .env.example)."
        )
    return genai.Client(api_key=api_key)


def recommend_outfit(
    occasion: str,
    wardrobe: list[dict],
    style_preference: Optional[str] = None,
) -> dict:
    """
    Takes an occasion string and the current wardrobe (list of items
    matching /shared/contracts/wardrobe_item.schema.json) and returns a
    recommendation matching /shared/contracts/chatbot_response.schema.json:

        {"occasion": str,
         "outfit": {"top": str | None, "bottom": str | None,
                    "shoes": str | None, "accessory": str | None},
         "reasoning": str}

    style_preference is an optional hint -- one of "feminine", "masculine",
    "no_preference", or None (treated the same as "no_preference") -- used
    to weigh a one-piece garment (dress/jumpsuit) against separates. It's
    advisory, not a hard rule: explicit cues in the occasion text itself
    (e.g. "I want to wear a dress") take priority. A chosen one-piece
    garment goes in the 'top' slot with 'bottom' left null, since the
    contract has no dedicated slot for it -- see reasoning for confirmation
    of which case applies.

    No DB access happens here -- the backend fetches the wardrobe and passes
    it in directly.
    """
    valid_ids = {item["id"] for item in wardrobe}
    style_hint = _STYLE_PREFERENCE_HINTS.get(
        style_preference or "no_preference", _STYLE_PREFERENCE_HINTS["no_preference"]
    )
    system_instruction = f"{_BASE_SYSTEM_INSTRUCTION}\n\n{style_hint}"

    prompt = (
        f"Occasion: {occasion}\n\n"
        "Wardrobe (JSON list of items):\n"
        f"{json.dumps(wardrobe, indent=2)}"
    )

    client = _client()
    model = os.environ.get("GEMINI_MODEL", DEFAULT_MODEL)

    try:
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                response_schema=_ChatbotResponse,
                temperature=0.4,
            ),
        )
    except Exception as exc:
        raise RuntimeError(f"Gemini API call failed: {exc}") from exc

    parsed = _ChatbotResponse.model_validate_json(response.text)
    outfit = parsed.outfit.model_dump()

    # Guardrail: the model must only ever reference real wardrobe ids.
    for slot, item_id in outfit.items():
        if item_id is not None and item_id not in valid_ids:
            outfit[slot] = None

    return {
        "occasion": occasion,  # authoritative -- don't trust a model rewrite
        "outfit": outfit,
        "reasoning": parsed.reasoning,
    }
