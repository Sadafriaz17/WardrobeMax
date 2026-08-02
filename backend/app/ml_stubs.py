"""
app/ml_stubs.py — deterministic stand-ins for the three ML services described
in /ml/*/README.md, so the API is fully functional end-to-end today.

Each function's signature and return shape matches its README exactly, so a
teammate can drop in the real implementation (Gemini/Ollama for tagging +
chatbot, CatVTON-over-ngrok for try-on) by replacing the function body only —
nothing in main.py needs to change.

    ml/tagging  -> tag_image(image_bytes) -> dict
    ml/chatbot  -> recommend_outfit(occasion, wardrobe) -> dict
    ml/tryon    -> generate_tryon(person_image_url, garment_image_urls) -> dict
"""
import hashlib
import os
from typing import Optional

TAGGING_BACKEND_URL = os.getenv("TAGGING_BACKEND_URL")  # e.g. real Gemini service
CHATBOT_BACKEND_URL = os.getenv("CHATBOT_BACKEND_URL")
TRYON_BACKEND_URL = os.getenv("TRYON_BACKEND_URL")  # e.g. ngrok tunnel to CatVTON

_TYPES = ["shirt", "t-shirt", "trousers", "jeans", "jacket", "dress", "skirt", "sneakers", "shoes"]
_COLORS = ["black", "white", "navy", "ivory", "beige", "olive", "charcoal", "denim blue", "burgundy"]
_FORMALITIES = ["casual", "semi-formal", "formal"]
_SEASONS = ["summer", "winter", "all-season"]


def _bucket(seed: str, options: list[str]) -> str:
    """Deterministic pseudo-random pick so repeated uploads of the same file
    always get the same tags (nicer for demos/tests than pure randomness)."""
    digest = hashlib.sha256(seed.encode()).hexdigest()
    return options[int(digest, 16) % len(options)]


def tag_image(image_bytes: bytes) -> dict:
    """
    STUB — replace with a real call to a vision model (Gemini API primary,
    local Ollama vision model fallback, per ml/tagging/README.md).

    Currently derives deterministic-but-varied tags from the image bytes so
    uploads behave sensibly without a live ML backend.
    """
    digest = hashlib.sha256(image_bytes).hexdigest()
    return {
        "type": _bucket(digest + "type", _TYPES),
        "color": _bucket(digest + "color", _COLORS),
        "formality": _bucket(digest + "formality", _FORMALITIES),
        "season": _bucket(digest + "season", _SEASONS),
    }


def recommend_outfit(occasion: str, wardrobe: list[dict]) -> dict:
    """
    STUB — replace with a real Gemini tool-calling call (ml/chatbot/README.md).

    Rule-based fallback: maps the occasion text to a target formality, then
    picks one item per role from the wardrobe that best matches it.
    """
    occasion_lower = (occasion or "").lower()
    if any(w in occasion_lower for w in ["wedding", "interview", "formal", "gala", "black tie"]):
        target_formality = "formal"
    elif any(w in occasion_lower for w in ["date", "dinner", "office", "meeting", "work", "semi"]):
        target_formality = "semi-formal"
    else:
        target_formality = "casual"

    role_to_types = {
        "top": ["shirt", "t-shirt", "blouse"],
        "bottom": ["trousers", "jeans", "skirt"],
        "shoes": ["shoes", "sneakers", "heels"],
        "accessory": ["belt", "watch", "bag", "jacket"],
    }

    def best_match(role: str) -> Optional[str]:
        candidates = [
            item for item in wardrobe
            if item.get("type", "").lower() in role_to_types[role]
        ]
        if not candidates:
            return None
        # Prefer exact formality match, then fall back to any candidate.
        exact = [c for c in candidates if c.get("formality") == target_formality]
        chosen = exact[0] if exact else candidates[0]
        return chosen.get("id")

    outfit = {role: best_match(role) for role in ["top", "bottom", "shoes", "accessory"]}
    picked = [v for v in outfit.values() if v]

    if not picked:
        reasoning = (
            f"I couldn't find enough tagged items in your wardrobe to build a "
            f"{target_formality} look for \"{occasion}\" yet — try uploading a few more pieces."
        )
    else:
        reasoning = (
            f"For \"{occasion}\", I put together a {target_formality} outfit from your closet, "
            f"balancing color and formality across the pieces you already own."
        )

    return {"occasion": occasion, "outfit": outfit, "reasoning": reasoning}


def generate_tryon(person_image_url: str, garment_image_urls: list[str]) -> dict:
    """
    STUB — replace with a real call to CatVTON over the ngrok tunnel
    (ml/tryon/README.md). For now, returns the person image unchanged so the
    try-on flow is testable end-to-end; swap this out once the tunnel URL is
    available (see TRYON_BACKEND_URL).
    """
    # In the real implementation this would POST to TRYON_BACKEND_URL with
    # {person_image_url, garment_image_urls} and return the composited image.
    return {"result_image_url": person_image_url}