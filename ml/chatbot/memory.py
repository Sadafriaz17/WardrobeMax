"""Per-conversation memory: preferences, structured outfit history, palette.

This module owns the *shape* of conversation state. The backend persists this
state as JSON on the ``chat_sessions`` row (``conversation_state`` column,
added additively by the accompanying migration) so it survives page reloads
and is scoped per session/user by the existing RLS policies — no cross-user
leakage.

The state accumulates across turns:

* ``preferences`` — the user's accumulated stated constraints: occasion,
  weather, gender, style, colors, formality. Follow-ups like "make it more
  formal" modify rather than replace this object.
* ``outfits`` — structured outfits from every assistant turn that produced a
  recommendation (parsed from the structured block), used for duplicate
  checking and "avoid these items" regeneration.
* ``messages`` — the rolling message window passed to the LLM (capped to
  avoid token blow-out; older turns are summarized into ``summarized_prefix``).
* ``palette`` — the selected color palette (id + color names + hex swatches),
  treated as a hard constraint on every subsequent generation until changed
  or cleared.

The module is pure (no DB access) so it can be unit-tested in isolation.
"""

from typing import Any, Optional

# Cap the number of raw history messages sent to the LLM per turn. Older
# messages are folded into a single summary prefix (see _summarize).
MAX_HISTORY_MESSAGES = 24

# Canonical preference keys recognized by the prompt.
PREFERENCE_KEYS = ("occasion", "weather", "gender", "style", "colors", "formality")

_EMPTY_STATE: dict[str, Any] = {
    "preferences": {},
    "outfits": [],
    "messages": [],
    "summarized_prefix": "",
    "palette": None,
}


def empty_conversation_state() -> dict[str, Any]:
    """Return a fresh, empty conversation state dict."""
    return {
        "preferences": {},
        "outfits": [],
        "messages": [],
        "summarized_prefix": "",
        "palette": None,
    }


def _merge_preferences(current: dict, update: dict) -> dict:
    """Merge an update into the accumulated preferences. Existing keys that
    the update doesn't mention are preserved; keys in the update replace the
    old value (unless the update value is empty/None, which keeps the old)."""
    merged = dict(current)
    for key, value in (update or {}).items():
        if not key or key not in PREFERENCE_KEYS:
            continue
        if value is None or (isinstance(value, str) and not value.strip()):
            continue
        merged[key] = str(value).strip()
    return merged


def update_preferences(state: dict, update: dict) -> dict:
    """Merge new constraints (occasion, weather, gender, style, colors,
    formality) into the accumulated preferences and return the new state."""
    state["preferences"] = _merge_preferences(state.get("preferences") or {}, update)
    return state


def add_message(state: dict, role: str, content: str) -> dict:
    """Append a message to the rolling window, trimming + summarizing older
    messages when the cap is exceeded. Returns the (mutated) state."""
    msgs = state.setdefault("messages", [])
    msgs.append({"role": role, "content": content})

    if len(msgs) > MAX_HISTORY_MESSAGES:
        overflow = msgs[: len(msgs) - MAX_HISTORY_MESSAGES]
        summary_parts = [f"{m['role']}: {m['content']}" for m in overflow]
        old_summary = state.get("summarized_prefix") or ""
        new_summary = (old_summary + "\n" + "\n".join(summary_parts)).strip()
        state["summarized_prefix"] = new_summary
        state["messages"] = msgs[len(msgs) - MAX_HISTORY_MESSAGES:]

    return state


def add_outfit(state: dict, outfit: dict) -> dict:
    """Append a structured outfit to the session's outfit history. Outfits
    missing required slots are normalized before storage. Nothing is stored
    if the outfit has no items at all."""
    normalized = {slot: (outfit.get(slot) or None) for slot in ("top", "bottom", "shoes", "accessory")}
    if not any(normalized.values()):
        return state
    state.setdefault("outfits", []).append(normalized)
    return state


def set_palette(state: dict, palette_id: str, color_names: list[str], hex_colors: list[str]) -> dict:
    """Persist the selected color palette on the conversation state."""
    state["palette"] = {
        "id": palette_id,
        "colors": color_names or [],
        "swatches": hex_colors or [],
    }
    return state


def clear_palette(state: dict) -> dict:
    """Clear the selected palette (user asked to drop the constraint)."""
    state["palette"] = None
    return state


def format_history_for_prompt(state: dict) -> tuple[str, list[dict]]:
    """Return ``(summarized_prefix, messages)`` — the two pieces the prompt
    builder needs to reconstruct the conversation context."""
    prefix = state.get("summarized_prefix") or ""
    messages = state.get("messages") or []
    return prefix, messages


def format_preference_summary(state: dict) -> str:
    """Render the accumulated preferences as a human-readable context block
    for the system prompt (empty string if nothing has been stated yet)."""
    prefs = state.get("preferences") or {}
    if not prefs:
        return ""
    parts = [f"{key}: {value}" for key, value in prefs.items() if value]
    if not parts:
        return ""
    return "\n".join(f"  - {p}" for p in parts)


def format_outfit_history(state: dict) -> str:
    """Render the structured outfit history as a context block for the
    system prompt (empty string if none yet)."""
    outfits = state.get("outfits") or []
    if not outfits:
        return ""
    lines = []
    for i, outfit in enumerate(outfits, 1):
        items = [f"{slot}: {value}" for slot, value in outfit.items() if value]
        lines.append(f"  Outfit {i}: {', '.join(items) if items else '(empty)'}")
    return "\n".join(lines)


def to_payload(state: dict) -> dict:
    """Return a JSON-serializable copy of the state (for DB persistence)."""
    return {
        "preferences": dict(state.get("preferences") or {}),
        "outfits": [dict(o) for o in (state.get("outfits") or [])],
        "messages": [dict(m) for m in (state.get("messages") or [])],
        "summarized_prefix": state.get("summarized_prefix") or "",
        "palette": dict(state["palette"]) if state.get("palette") else None,
    }


def from_payload(payload: Optional[dict]) -> dict[str, Any]:
    """Deserialize a conversation state that was persisted in the DB, with
    safe defaults for any missing/unknown keys."""
    if not payload:
        return empty_conversation_state()

    state = empty_conversation_state()

    prefs = payload.get("preferences")
    if isinstance(prefs, dict):
        state["preferences"] = dict(prefs)

    outfits = payload.get("outfits")
    if isinstance(outfits, list):
        state["outfits"] = [
            {slot: (o.get(slot) or None) for slot in ("top", "bottom", "shoes", "accessory")}
            for o in outfits
            if isinstance(o, dict)
        ]

    messages = payload.get("messages")
    if isinstance(messages, list):
        state["messages"] = [
            {"role": m.get("role") if m.get("role") in ("user", "assistant") else "user",
             "content": str(m.get("content", ""))}
            for m in messages
            if isinstance(m, dict) and m.get("content")
        ]

    prefix = payload.get("summarized_prefix")
    if isinstance(prefix, str):
        state["summarized_prefix"] = prefix

    palette = payload.get("palette")
    if isinstance(palette, dict) and palette.get("id"):
        state["palette"] = {
            "id": str(palette["id"]),
            "colors": [str(c) for c in (palette.get("colors") or []) if c],
            "swatches": [str(s) for s in (palette.get("swatches") or []) if s],
        }

    return state


def apply_message_update(state: dict, user_text: str, assistant_text: str) -> dict:
    """After an LLM turn completes, record both the user message and the
    assistant's reply in the rolling message window. Returns state."""
    state = add_message(state, "user", user_text)
    if assistant_text:
        state = add_message(state, "assistant", assistant_text)
    return state


def extract_preferences_from_text(text: str) -> dict:
    """Best-effort extraction of preference-like phrases from the user's raw
    message. Kept deliberately simple — the LLM does deep constraint parsing;
    this only seeds the accumulated preferences with gross signals so the
    prompt can always reference *something* concrete."""
    prefs: dict[str, str] = {}
    lower = (text or "").lower()

    if any(word in lower for word in ("rain", "raining", "rainy", "snow", "snowing", "cold", "chilly", "freezing", "summer", "hot", "warm", "spring", "fall", "winter")):
        first = next((w for w in ("rain", "raining", "rainy", "snow", "snowing", "cold", "chilly", "freezing", "hot", "summer", "winter", "spring", "fall", "warm") if w in lower), None)
        if first:
            prefs["weather"] = first

    if any(word in lower for word in ("formal", "semi-formal", "casual", "business", "interview", "date", "party", "wedding", "workout", "gym", "hike", "beach", "brunch")):
        first = next((w for w in ("formal", "casual", "business", "interview", "date", "party", "wedding", "workout", "gym", "hike", "beach", "brunch") if w in lower), None)
        if first:
            prefs["occasion"] = first

    if "formal" in lower and "occasion" not in prefs:
        prefs["formality"] = "formal"
    elif "casual" in lower and "formality" not in prefs:
        prefs["formality"] = "casual"

    return prefs