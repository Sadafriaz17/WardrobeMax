"""
app/ml_stubs.py — integration seam for the ML services.

    ml/tagging  -> remove_background(image_bytes) -> bytes              [real, see below]
    ml/tagging  -> tag_image(image_bytes) -> dict                       [real, see below]
    ml/chatbot  -> recommend_outfit(occasion, wardrobe) -> dict         [real, see below]
    ml/tryon    -> generate_tryon(person_image_url, garment_image_urls) -> dict  [real, see below]

All of these delegate to the real implementations in /ml/tagging,
/ml/chatbot, and /ml/tryon -- see those folders' READMEs for setup, API
keys, and measured latency.
"""
import os
import sys
import tempfile
from pathlib import Path

TAGGING_BACKEND_URL = os.getenv("TAGGING_BACKEND_URL")  # e.g. real Gemini service
CHATBOT_BACKEND_URL = os.getenv("CHATBOT_BACKEND_URL")
TRYON_BACKEND_URL = os.getenv("TRYON_BACKEND_URL")  # e.g. ngrok tunnel to CatVTON

_REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_REPO_ROOT / "ml" / "chatbot"))
sys.path.insert(0, str(_REPO_ROOT / "ml" / "tryon"))
sys.path.insert(0, str(_REPO_ROOT / "ml" / "tagging"))

from dotenv import load_dotenv  # noqa: E402

# chatbot.py / tryon.py / tag_image.py call load_dotenv() with no args,
# which only checks the *current working directory* -- load all three
# explicitly since this process runs from backend/, not ml/*.
load_dotenv(_REPO_ROOT / "ml" / "chatbot" / ".env")
load_dotenv(_REPO_ROOT / "ml" / "tryon" / ".env")
load_dotenv(_REPO_ROOT / "ml" / "tagging" / ".env")

from chatbot import recommend_outfit as _real_recommend_outfit  # noqa: E402
from chatbot import recommend_outfit_stream as _real_recommend_outfit_stream  # noqa: E402
from palettes import generate_color_palettes as _real_generate_color_palettes  # noqa: E402
from tryon import get_tryon_result as _real_get_tryon_result  # noqa: E402
from tag_image import tag_image as _real_tag_image  # noqa: E402
from remove_background import remove_background as _real_remove_background  # noqa: E402

# ml/tagging's own allowed "season" values (spring, summer, fall, winter,
# all-season) were drafted before being confirmed against the real
# wardrobe_items.season DB enum (summer, winter, all-season only) -- see
# ml/tagging/README.md's own note that this needs a whole-team contract
# conversation, not a solo fix. Until that happens, normalize here so a
# real Gemini response of e.g. "fall" doesn't hit a MySQL enum error.
_SEASON_TO_DB_ENUM = {
    "spring": "all-season",
    "fall": "all-season",
    "unknown": "all-season",
}


def remove_background(image_bytes: bytes) -> bytes:
    """
    Delegates to the real ml/tagging implementation (rembg, local, no API
    key). Returns PNG bytes, garment isolated on a transparent background --
    see ml/tagging/remove_background.py for the fallback behavior if the
    cutout itself fails.
    """
    return _real_remove_background(image_bytes)


def tag_image(image_bytes: bytes) -> dict:
    """
    Delegates to the real ml/tagging implementation (Gemini primary, Ollama
    fallback). ml/tagging's tag_image() takes a file path or URL, not raw
    bytes, so this writes the bytes to a temp file first.

    Suffix must be .png, not .jpg: the caller is always the post-
    remove_background() cutout (see worker.py's handle_item_job), which is
    always PNG. tag_image.py guesses the MIME type it sends to the vision
    API purely from this extension -- a .jpg suffix on real PNG bytes
    declares "image/jpeg" for content that isn't, which was silently
    corrupting every tagging call since background removal was added.
    """
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
        tmp.write(image_bytes)
        tmp_path = tmp.name
    try:
        tags = _real_tag_image(tmp_path)
    finally:
        os.unlink(tmp_path)

    tags["season"] = _SEASON_TO_DB_ENUM.get(tags["season"], tags["season"])
    return tags


def recommend_outfit(
    occasion: str,
    wardrobe: list[dict],
    style_preference: str | None = None,
    conversation_history: list[dict] | None = None,
    previously_recommended_outfits: list[dict] | None = None,
    conversation_state: dict | None = None,
    is_regenerate: bool = False,
) -> dict:
    """Delegates to the real ml/chatbot implementation (Groq-backed).

    conversation_history and previously_recommended_outfits are passed
    through so the LLM can maintain context and avoid duplicate outfits.
    conversation_state is the richer per-session state (accumulated
    preferences, structured outfit history, selected palette) — when
    supplied it supersedes the two legacy kwargs (see ml/chatbot/memory.py).
    is_regenerate triggers the server-side duplicate guard (see
    ml/chatbot/chatbot.py).
    """
    return _real_recommend_outfit(
        occasion,
        wardrobe,
        style_preference=style_preference,
        conversation_history=conversation_history,
        previously_recommended_outfits=previously_recommended_outfits,
        conversation_state=conversation_state,
        is_regenerate=is_regenerate,
    )


def recommend_outfit_stream(
    occasion: str,
    wardrobe: list[dict],
    style_preference: str | None = None,
    conversation_history: list[dict] | None = None,
    previously_recommended_outfits: list[dict] | None = None,
    conversation_state: dict | None = None,
    is_regenerate: bool = False,
):
    """Delegates to the real ml/chatbot streaming implementation (Groq-backed).

    Yields dicts of the form:
      {"type": "reasoning", "content": "<partial text>"}
      {"type": "outfit", "outfit": {...}}
      {"type": "done", "result": {...}}
    """
    return _real_recommend_outfit_stream(
        occasion,
        wardrobe,
        style_preference=style_preference,
        conversation_history=conversation_history,
        previously_recommended_outfits=previously_recommended_outfits,
        conversation_state=conversation_state,
        is_regenerate=is_regenerate,
    )


def generate_color_palettes(wardrobe: list[dict]) -> list[dict]:
    """Analyze the user's wardrobe and return real, achievable color palettes
    (each palette is only offered if items in that color family exist)."""
    return _real_generate_color_palettes(wardrobe)


def generate_tryon(
    person_image_url: str,
    garment_image_urls: list[str],
    garment_types: list[str] | None = None,
) -> dict:
    """
    Delegates to the real ml/tryon implementation (get_tryon_result, see
    ml/tryon/README.md for which stage -- HF Space stub or Modal -- is
    currently active).

    garment_types (optional, same order as garment_image_urls) is each
    garment's wardrobe `type` (e.g. "dress", "shirt") -- lets ml/tryon
    target the correct body region per garment instead of guessing by list
    position. Pass the caller's already-resolved wardrobe item types.

    person_image_url and garment_image_urls are expected to already be
    public, absolute URLs (uploads now go straight to Supabase Storage --
    see main.py's _upload_to_storage -- so there's no local/relative path
    to resolve, and no tunnel needed for Stage A/B to fetch them).
    """
    return _real_get_tryon_result(person_image_url, garment_image_urls, garment_types=garment_types)