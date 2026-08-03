"""Occasion-aware outfit recommendation, backed by the Groq API.

Exposes a single function, recommend_outfit(), for the backend to call
directly (in-process) or wrap in an HTTP endpoint. This module never touches
the database -- the caller fetches the wardrobe and passes it in.
"""

import json
import os
from typing import Optional

from dotenv import load_dotenv
from groq import Groq
from pydantic import BaseModel

load_dotenv()

# gpt-oss models are currently the only ones on Groq supporting strict
# json_schema structured output (constrained decoding, not best-effort) --
# see https://console.groq.com/docs/structured-outputs.
DEFAULT_MODEL = "openai/gpt-oss-20b"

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


# Hand-written rather than derived from the pydantic models above -- Groq's
# strict mode rejects schemas with pydantic's auto-generated "default"/anyOf
# metadata. Optionality is expressed via a ["string", "null"] type union and
# every field listed in "required" instead (same convention OpenAI's
# structured outputs uses, which this mirrors).
_RESPONSE_JSON_SCHEMA = {
    "type": "object",
    "properties": {
        "occasion": {"type": "string"},
        "outfit": {
            "type": "object",
            "properties": {
                "top": {"type": ["string", "null"]},
                "bottom": {"type": ["string", "null"]},
                "shoes": {"type": ["string", "null"]},
                "accessory": {"type": ["string", "null"]},
            },
            "required": ["top", "bottom", "shoes", "accessory"],
            "additionalProperties": False,
        },
        "reasoning": {"type": "string"},
    },
    "required": ["occasion", "outfit", "reasoning"],
    "additionalProperties": False,
}


def _client() -> Groq:
    api_key = os.environ.get("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError(
            "GROQ_API_KEY is not set. Get a free key at "
            "https://console.groq.com/keys and put it in "
            "ml/chatbot/.env (see .env.example)."
        )
    return Groq(api_key=api_key)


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
    model = os.environ.get("GROQ_MODEL", DEFAULT_MODEL)

    try:
        response = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": prompt},
            ],
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "chatbot_response",
                    "strict": True,
                    "schema": _RESPONSE_JSON_SCHEMA,
                },
            },
            temperature=0.4,
        )
    except Exception as exc:
        raise RuntimeError(f"Groq API call failed: {exc}") from exc

    parsed = _ChatbotResponse.model_validate_json(response.choices[0].message.content)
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
