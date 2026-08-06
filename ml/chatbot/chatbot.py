"""Occasion-aware outfit recommendation, backed by the Groq API.

This module is organized into four concerns, per the upgrade requirements:

  1. **Prompt construction** — ``_build_messages`` + the rewritten system
     prompt (§6). Reads the user's accumulated preferences, previously
     suggested outfits, and the selected color palette from the per-session
     conversation state (see ``memory.py``).
  2. **Streaming transport** — ``recommend_outfit_stream`` yields the same
     chunk contract as before (``reasoning`` / ``outfit`` / ``done`` /
     ``error``) so existing frontend consumers keep working; the non-stream
     ``recommend_outfit`` remains as the backwards-compatible fallback.
  3. **Conversation memory** — handled by ``memory.py``; the backend
     persists/conversation state and passes it in here as
     ``conversation_state``.
  4. **Duplicate-detection / regeneration** — after generation, if the user
     requested a *different* outfit and the new outfit is identical (or
     near-identical — only accessories changed) to one already suggested in
     this conversation, we regenerate once with an explicit "avoid these
     items" list before returning. This server-side guard prevents silent
     duplicates even when the model ignores the prompt instruction
     (root cause of the original duplicate-outfit bug).

The two public functions:

    recommend_outfit(occasion, wardrobe, style_preference=None,
                     conversation_history=None,
                     previously_recommended_outfits=None,
                     conversation_state=None, is_regenerate=False) -> dict
        Synchronous, non-streaming.

    recommend_outfit_stream(..., same new kwargs ...) -> Iterator[dict]
        Streaming (SSE chunks).

``conversation_state`` is a dict as produced by ``memory.from_payload()``;
it supersedes the older ``conversation_history`` /
``previously_recommended_outfits`` kwargs, which are kept for backwards
compatibility and merged in as a fallback when no state dict is supplied.

This module never touches the database — the caller fetches the wardrobe and
session state and passes them in.
"""

import json
import os
import re
from typing import Iterator, Optional

from dotenv import load_dotenv
from groq import Groq
from pydantic import BaseModel

from memory import format_outfit_history, format_preference_summary
from outfit_utils import find_duplicate_index, normalize_outfit
from palettes import format_palette_prompt

load_dotenv()

# gpt-oss models are currently the only ones on Groq supporting strict
# json_schema structured output (constrained decoding, not best-effort) --
# see https://console.groq.com/docs/structured-outputs.
DEFAULT_MODEL = "openai/gpt-oss-20b"

# How many items changing counts as "genuinely different" (see §3). We use a
# threshold of 3 of 4 slots: if only the accessory changed, it's a duplicate.
_DUPLICATE_THRESHOLD = 3

# ── System prompt (rewritten per §6) ──────────────────────────────────────────
# The persona line mirrors §6: a professional AI fashion stylist having a
# conversation, not a JSON generator. The response-format section implements
# §1 (reason first, then a parseable structured block) while keeping the
# machine-readable outfit ids in the JSON contract so the existing API shape
# is preserved.
_BASE_SYSTEM_INSTRUCTION = (
    "You are a professional AI fashion stylist having a conversation with the "
    "user — not a JSON generator. Your job is to help them find outfits from "
    "their actual wardrobe that suit their occasion, weather, body type, color "
    "preferences, and personal style.\n\n"

    "IMPORTANT RESPONSE FORMAT:\n"
    "REASONING (2-4 sentences, this is the ONLY free text you write): "
    "Acknowledge the user's intent and explain WHY this combination fits. "
    "This must reference the user's actual stated constraints (occasion, "
    "weather, style, color preference, body type if given) — never generic "
    "filler. If a color palette is active for this conversation, explicitly "
    "say you've kept the outfit within it. Refer to items only by their "
    "color/type (e.g. \"the pink shirt\") — NEVER include an item's id/UUID "
    "in this prose, it's an internal identifier the user should never see. "
    "Do NOT append any labeled block (\"Top: ...\", \"Bottom: ...\", etc.) "
    "to this text — the outfit itself is reported ONLY through the separate "
    "structured `outfit` field below, never as text in `reasoning`.\n\n"

    "OUTFIT FIELD (top/bottom/shoes/accessory): each value MUST be the "
    "exact `id` string copied character-for-character from the wardrobe "
    "list below — never an item's description, name, color, or type. Using "
    "anything other than a verbatim id from the list breaks the app (the "
    "item silently fails to render). Leave a slot null if nothing in the "
    "wardrobe suits it, and say so in the reasoning.\n\n"

    "CONVERSATION MEMORY:\n"
    "You will be given the list of outfits already suggested in this "
    "conversation. Do NOT repeat an identical combination unless the user "
    "explicitly asks to see a previous one again. When the user asks for "
    "another option / a different combination, you MUST change at least the "
    "Top and/or Bottom (not just the accessories) wherever reasonable "
    "alternatives exist in the wardrobe.\n"
    "Always retain the user's previously established constraints (occasion, "
    "weather, gender, style, color preferences) across turns unless the new "
    "message explicitly overrides them.\n\n"

    "WARDROBE:\n"
    "You will be given a JSON list of the user's wardrobe items (each with id, "
    "type, color, formality, season). You may only reference item ids that "
    "appear in this list — never invent an id or an item outside it. If no "
    "wardrobe item suits a slot, say so in your reasoning and leave that slot "
    "as null.\n\n"

    "ONE-PIECE GARMENTS:\n"
    "The outfit schema has no separate slot for a one-piece garment (dress, "
    "jumpsuit, romper): if you choose one, put its id in 'top' and leave "
    "'bottom' null, and say so explicitly in your reasoning (e.g. \"a full "
    "dress, so no separate bottom needed\").\n\n"

    "STYLE PREFERENCE:\n"
    "The user's style preference (feminine, masculine, or no_preference) is a "
    "background signal, not a hard rule. If the occasion text itself explicitly "
    "asks for something else (e.g. \"I want to wear a dress tonight\" or \"just "
    "a shirt and jeans\"), honor that instead."
)

_STYLE_PREFERENCE_HINTS = {
    "feminine": (
        "The user's stated style preference is feminine. If the wardrobe "
        "has a dress or similar one-piece garment that suits the occasion, "
        "prefer it over separates -- but only if it genuinely fits the "
        "occasion and is actually available; don't force a dress that "
        "doesn't suit a formal/cold/active occasion, and never invent one "
        "that isn't in the wardrobe."
    ),
    "masculine": (
        "The user's stated style preference is masculine. Prefer separates "
        "(a top + bottom, e.g. shirt with trousers/jeans) over a one-piece "
        "garment like a dress, even if one is available in the wardrobe."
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


# The prompt instructs the model to describe items by color/type only, never
# by their wardrobe-item id/UUID -- but LLMs don't reliably follow prose
# instructions, so this is a defensive backstop applied to every reasoning
# string before it reaches the frontend (both the streamed partials and the
# final non-streaming result).
_ID_PARENTHETICAL_RE = re.compile(r"\s*\(\s*id:?\s*[0-9a-fA-F-]{8,}\s*\)", re.IGNORECASE)
_BARE_UUID_RE = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)


def _strip_item_ids(text: str) -> str:
    if not text:
        return text
    cleaned = _ID_PARENTHETICAL_RE.sub("", text)
    cleaned = _BARE_UUID_RE.sub("", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\s+([.,])", r"\1", cleaned)
    return cleaned.strip()


class _Outfit(BaseModel):
    top: Optional[str] = None
    bottom: Optional[str] = None
    shoes: Optional[str] = None
    accessory: Optional[str] = None


class _ChatbotResponse(BaseModel):
    occasion: str
    outfit: _Outfit
    reasoning: str


# Hand-written rather than derived from the pydantic models above — Groq's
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


def _resolve_item_desc(item_id: str, wardrobe: list[dict]) -> str:
    """Resolve a wardrobe item id to a human-readable description."""
    for item in wardrobe:
        if item.get("id") == item_id:
            return f"{item.get('color', 'unknown')} {item.get('type', 'item')}"
    return item_id


def _build_messages(
    user_text: str,
    wardrobe: list[dict],
    style_preference: Optional[str],
    conversation_state: Optional[dict],
    is_regenerate: bool,
    avoid_items: Optional[list[dict]] = None,
) -> list[dict]:
    """Build the full message list (system + history + current user message).

    ``conversation_state`` (from memory.from_payload) supplies:
      * accumulated preferences (occasion/weather/gender/style/colors),
      * the structured outfit history,
      * the rolling message window,
      * the selected color palette (hard constraint).

    ``avoid_items`` is an optional list of outfit dicts (from a duplicate
    guard retry) whose items must NOT be reused.
    """
    state = conversation_state or {}
    style_hint = _STYLE_PREFERENCE_HINTS.get(
        style_preference or "no_preference", _STYLE_PREFERENCE_HINTS["no_preference"]
    )

    # ── Context blocks appended to the system instruction ──────────────────
    context_blocks = [style_hint]

    pref_summary = format_preference_summary(state)
    if pref_summary:
        context_blocks.append(
            "ACCUMULATED USER CONSTRAINTS IN THIS CONVERSATION (retain all of "
            "these unless the newest message overrides them):\n" + pref_summary
        )

    outfit_history = format_outfit_history(state)
    if outfit_history:
        context_blocks.append(
            "OUTFITS ALREADY SUGGESTED IN THIS CONVERSATION (do not repeat an "
            "identical combination):\n" + outfit_history
        )

    palette = state.get("palette")
    if palette and palette.get("id"):
        context_blocks.append(
            format_palette_prompt(palette.get("id"), palette.get("colors"))
        )

    # Avoid-items block from a duplicate-guard retry.
    if avoid_items:
        lines = []
        for i, outfit in enumerate(avoid_items, 1):
            items = [f"{slot}: {_resolve_item_desc(v, wardrobe)}" for slot, v in outfit.items() if v]
            lines.append(f"  Outfit {i}: {', '.join(items) if items else '(empty)'}")
        context_blocks.append(
            "CRITICAL — DO NOT REUSE ANY OF THESE ITEMS:\n"
            + "\n".join(lines)
            + "\n\nThe previous generation repeated a combination already "
            "shown to the user. You MUST pick a genuinely different outfit — "
            "change at least the Top and/or Bottom, and avoid the items above "
            "wherever reasonable alternatives exist in the wardrobe."
        )

    system_instruction = f"{_BASE_SYSTEM_INSTRUCTION}\n\n" + "\n\n".join(context_blocks)

    messages: list[dict] = [{"role": "system", "content": system_instruction}]

    # ── Rolling message window from session state ──────────────────────────
    # Older turns are already folded into a summarized prefix (memory.py caps
    # the window at MAX_HISTORY_MESSAGES) so we never blow the token budget.
    summarized = state.get("summarized_prefix")
    if summarized:
        messages.append({"role": "user", "content": f"(Earlier in this conversation:)\n{summarized}"})

    for msg in state.get("messages") or []:
        role = msg.get("role")
        content = msg.get("content", "")
        if role in ("user", "assistant"):
            messages.append({"role": role, "content": content})

    # ── Current user message ───────────────────────────────────────────────
    # For a regeneration, the raw message is usually "another option" or an
    # emoji/button tap — the LLM already has the accumulated constraints from
    # the system block, so restate the intent explicitly.
    if is_regenerate:
        user_part = (
            f"{user_text}\n\n"
            "I'd like a DIFFERENT outfit than the one(s) you've already "
            "suggested. Keep all previously established constraints. "
            "Change at least the Top and/or Bottom where the wardrobe allows."
        )
    else:
        user_part = user_text

    user_content = (
        f"{user_part}\n\n"
        f"Wardrobe (JSON list of items — only these ids may be used):\n"
        f"{json.dumps(wardrobe, indent=2)}"
    )
    messages.append({"role": "user", "content": user_content})

    return messages


def _recover_by_description(value: str, wardrobe: list[dict]) -> Optional[str]:
    """The prompt requires the model to use exact wardrobe ids, but it
    occasionally writes a description (e.g. "black t-shirt") into a slot
    instead -- if we just null that out, the user sees reasoning that names
    a chosen item but no image/buttons for it at all (confusing). Try to
    recover the real id by checking whether the item's type AND color both
    appear as substrings of the description (substring, not word-set, so
    hyphenated types like "t-shirt" still match); only recover on an
    unambiguous single match."""
    text = value.lower()
    matches = [
        item["id"] for item in wardrobe
        if item.get("type") and item.get("color")
        and str(item["type"]).lower() in text
        and str(item["color"]).lower() in text
    ]
    return matches[0] if len(matches) == 1 else None


def _guard_valid_ids(outfit: dict, valid_ids: set, wardrobe: Optional[list[dict]] = None) -> dict:
    """Null out any slot referencing an id that isn't in the wardrobe --
    unless it can be unambiguously recovered from a description (see
    ``_recover_by_description``)."""
    for slot, item_id in outfit.items():
        if item_id is not None and item_id not in valid_ids:
            recovered = _recover_by_description(item_id, wardrobe) if wardrobe else None
            outfit[slot] = recovered
    return outfit


def _call_single(messages: list[dict], client: Groq, model: str, temperature: float = 0.7) -> _ChatbotResponse:
    """Run a single non-streaming LLM call and parse the structured response."""
    response = client.chat.completions.create(
        model=model,
        messages=messages,
        response_format={
            "type": "json_schema",
            "json_schema": {
                "name": "chatbot_response",
                "strict": True,
                "schema": _RESPONSE_JSON_SCHEMA,
            },
        },
        temperature=temperature,
    )
    return _ChatbotResponse.model_validate_json(response.choices[0].message.content)


def _stream_llm(messages: list[dict], client: Groq, model: str, temperature: float = 0.7) -> Iterator[dict]:
    """Stream an LLM call, yielding reasoning partial chunks as they arrive.

    Yields ``{"type": "reasoning", "content": <partial text>}`` for every
    token burst whose accumulated JSON parses far enough to expose some of the
    ``reasoning`` string. On completion the full content is returned to the
    caller via ``{"type": "_complete", "content": <full JSON>}``.
    """
    response = client.chat.completions.create(
        model=model,
        messages=messages,
        response_format={
            "type": "json_schema",
            "json_schema": {
                "name": "chatbot_response",
                "strict": True,
                "schema": _RESPONSE_JSON_SCHEMA,
            },
        },
        temperature=temperature,
        stream=True,
    )
    full_content = ""
    for chunk in response:
        delta = chunk.choices[0].delta
        if delta.content:
            full_content += delta.content
            partial = _try_extract_partial(full_content)
            if partial:
                yield {"type": "reasoning", "content": _strip_item_ids(partial)}
    yield {"type": "_complete", "content": full_content}


def _finish_result(
    full_content: str,
    occasion: str,
    valid_ids: set,
    wardrobe: list[dict],
) -> dict:
    """Parse streamed JSON content into the final recommendation dict."""
    parsed = _ChatbotResponse.model_validate_json(full_content)
    outfit = _guard_valid_ids(parsed.outfit.model_dump(), valid_ids, wardrobe)
    return {
        "occasion": occasion,
        "outfit": outfit,
        "reasoning": _strip_item_ids(parsed.reasoning),
    }


# ── Public: non-streaming ─────────────────────────────────────────────────────

def recommend_outfit(
    occasion: str,
    wardrobe: list[dict],
    style_preference: Optional[str] = None,
    conversation_history: Optional[list[dict]] = None,
    previously_recommended_outfits: Optional[list[dict]] = None,
    conversation_state: Optional[dict] = None,
    is_regenerate: bool = False,
) -> dict:
    """Return one outfit recommendation for ``occasion``.

    Parameters are backwards-compatible with the original signature. New
    parameters:

    ``conversation_state`` — a dict from ``memory.from_payload()`` holding the
        accumulated preferences, structured outfit history, rolling message
        window, and selected palette. When supplied it supersedes
        ``conversation_history`` / ``previously_recommended_outfits``.
    ``is_regenerate`` — True when the caller detected a "give me a different
        outfit" intent (UI regenerate button or intent classifier). Triggers
        the server-side duplicate guard: if the generated outfit is identical
        or near-identical (only accessories differ) to one already suggested,
        we regenerate once with an explicit avoid-items list.
    """
    valid_ids = {item["id"] for item in wardrobe}
    state = _prepare_state(conversation_state, conversation_history, previously_recommended_outfits)

    messages = _build_messages(
        occasion, wardrobe, style_preference, state,
        is_regenerate=is_regenerate,
    )

    client = _client()
    model = os.environ.get("GROQ_MODEL", DEFAULT_MODEL)

    try:
        parsed = _call_single(messages, client, model)
    except Exception as exc:
        raise RuntimeError(f"Groq API call failed: {exc}") from exc

    outfit = _guard_valid_ids(parsed.outfit.model_dump(), valid_ids, wardrobe)

    # ── Duplicate guard: regenerate once with avoid-items ──────────────────
    prev_outfits = state.get("outfits") or []
    if is_regenerate and find_duplicate_index(outfit, prev_outfits, _DUPLICATE_THRESHOLD) is not None:
        retry_messages = _build_messages(
            occasion, wardrobe, style_preference, state,
            is_regenerate=True,
            avoid_items=prev_outfits,
        )
        try:
            parsed = _call_single(retry_messages, client, model, temperature=0.9)
            outfit = _guard_valid_ids(parsed.outfit.model_dump(), valid_ids, wardrobe)
        except Exception as exc:
            raise RuntimeError(f"Groq API call failed (retry): {exc}") from exc

    resolved_occasion = _resolved_occasion(state, occasion)
    return {
        "occasion": resolved_occasion,
        "outfit": outfit,
        "reasoning": _strip_item_ids(parsed.reasoning),
    }


# ── Public: streaming ─────────────────────────────────────────────────────────

def recommend_outfit_stream(
    occasion: str,
    wardrobe: list[dict],
    style_preference: Optional[str] = None,
    conversation_history: Optional[list[dict]] = None,
    previously_recommended_outfits: Optional[list[dict]] = None,
    conversation_state: Optional[dict] = None,
    is_regenerate: bool = False,
) -> Iterator[dict]:
    """Streaming version of ``recommend_outfit``.

    Yields the same chunk contract as before:

      {"type": "reasoning", "content": "<partial text>"}
      {"type": "outfit", "outfit": {...}}
      {"type": "done", "result": {<full recommendation>}}

    Plus the same duplicate-guard retry as the non-streaming path: if the
    user asked for a genuinely different outfit and the model repeated one,
    we stream a second generation with an explicit avoid-items list before
    emitting ``outfit``/``done``.
    """
    valid_ids = {item["id"] for item in wardrobe}
    state = _prepare_state(conversation_state, conversation_history, previously_recommended_outfits)
    prev_outfits = state.get("outfits") or []

    messages = _build_messages(
        occasion, wardrobe, style_preference, state,
        is_regenerate=is_regenerate,
    )

    client = _client()
    model = os.environ.get("GROQ_MODEL", DEFAULT_MODEL)

    attempts = 0
    while True:
        try:
            stream = _stream_llm(messages, client, model, temperature=0.7 + (0.2 * attempts))
        except Exception as exc:
            yield {"type": "error", "error": f"Groq API call failed: {exc}"}
            return

        # When a regeneration might be retried (is_regenerate=True), buffer
        # the reasoning chunks instead of forwarding them immediately — a
        # duplicate check may discard this attempt entirely. For normal
        # (non-regenerate) turns we stream reasoning straight through.
        reasoning_buffer: list[dict] = []
        stream_reasoning_live = not is_regenerate

        result = None
        for chunk in stream:
            if chunk["type"] == "_complete":
                try:
                    result = _finish_result(chunk["content"], occasion, valid_ids, wardrobe)
                except Exception as exc:
                    yield {"type": "error", "error": f"Failed to parse model output: {exc}"}
                    return
                break
            # chunk is a reasoning partial
            if stream_reasoning_live:
                yield chunk
            else:
                reasoning_buffer.append(chunk)

        if result is None:
            return

        # Duplicate guard: regenerate once if the user wanted a different outfit.
        if (
            is_regenerate
            and attempts < 1
            and find_duplicate_index(result["outfit"], prev_outfits, _DUPLICATE_THRESHOLD) is not None
        ):
            attempts += 1
            messages = _build_messages(
                occasion, wardrobe, style_preference, state,
                is_regenerate=True,
                avoid_items=prev_outfits,
            )
            # Discard the buffered reasoning from this failed attempt — the
            # retry's reasoning (which references the new, valid outfit) is
            # what the client should see.
            reasoning_buffer = []
            continue  # restart the stream with avoid-items instructions

        # Flush buffered reasoning (regenerate path that passed the guard).
        for chunk in reasoning_buffer:
            yield chunk

        result["occasion"] = _resolved_occasion(state, occasion)
        yield {"type": "outfit", "outfit": result["outfit"]}
        yield {"type": "done", "result": result}
        return


# ── Shared helpers ────────────────────────────────────────────────────────────

def _prepare_state(
    conversation_state: Optional[dict],
    conversation_history: Optional[list[dict]],
    previously_recommended_outfits: Optional[list[dict]],
) -> dict:
    """Merge legacy kwargs into a conversation_state dict when one wasn't
    supplied (backwards compatibility)."""
    if conversation_state is not None:
        return conversation_state

    state: dict = {
        "preferences": {},
        "outfits": [],
        "messages": [],
        "summarized_prefix": "",
        "palette": None,
    }
    if conversation_history:
        state["messages"] = [
            {"role": m.get("role") if m.get("role") in ("user", "assistant") else "user",
             "content": str(m.get("content", ""))}
            for m in conversation_history
            if isinstance(m, dict) and m.get("content")
        ]
    if previously_recommended_outfits:
        state["outfits"] = [
            normalize_outfit(o) for o in previously_recommended_outfits if isinstance(o, dict)
        ]
    return state


def _resolved_occasion(state: dict, raw_text: str) -> str:
    """Return the authoritative occasion label for the response (the
    accumulated preference if one exists — e.g. when the user just asked for
    "another option" — otherwise the raw message text)."""
    prefs = state.get("preferences") or {}
    occasion = prefs.get("occasion")
    return occasion if occasion else raw_text


def _try_extract_partial(content: str) -> Optional[str]:
    """Attempt to extract a partial reasoning string from accumulated JSON
    content that may not yet be complete.

    With structured output, the model emits JSON token-by-token. We try to
    find the "reasoning" field value and return whatever text has been
    emitted so far. If the content isn't parseable yet, we return None.
    """
    marker = '"reasoning":'
    idx = content.find(marker)
    if idx == -1:
        return None

    rest = content[idx + len(marker):]
    rest = rest.lstrip()
    if not rest or rest[0] != '"':
        return None

    result = []
    i = 1  # skip opening quote
    while i < len(rest):
        ch = rest[i]
        if ch == '\\' and i + 1 < len(rest):
            result.append(rest[i:i + 2])
            i += 2
        elif ch == '"':
            break
        else:
            result.append(ch)
            i += 1

    if result:
        text = ''.join(result)
        text = text.replace('\\n', '\n').replace('\\t', '\t').replace('\\"', '"').replace('\\\\', '\\')
        return text
    return None