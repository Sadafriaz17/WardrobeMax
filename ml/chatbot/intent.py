"""Lightweight intent classification for the stylist chat.

Detects two things the prompt needs to know:

* ``is_alternative_request(text)`` — is the user asking for a *different*
  outfit ("another option", "I don't like this", "change it", ...)?
* ``extract_color_preference(text)`` — did the user state an explicit color
  preference in this message (e.g. "something blue", "in black")?

These are deliberately light (regex/keyword-based) so they never block a
turn on an extra LLM round-trip. The explicit "🔄 Regenerate" UI action is
the authoritative signal; this classifier is just a fallback when the user
types the request instead.
"""

import re
from typing import Optional

# ── Alternative-request signal ────────────────────────────────────────────────
# Phrases that indicate the user wants a *different* outfit rather than a new
# occasion. Kept broad, but the frontend's "🔄 Regenerate" button is the
# unambiguous path — this classifier is only a fallback for typed requests.
_ALTERNATIVE_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\banother\s+(outfit|option|recommendation|combination|look|one)\b", re.I),
    re.compile(r"\bdifferent\s+(outfit|option|combination|look|one|thing)\b", re.I),
    re.compile(r"\bsomething\s+(different|else)\b", re.I),
    re.compile(r"\bi\s+don'?t\s+like\s+(this|it|that)\b", re.I),
    re.compile(r"\bnot\s+this\s+one\b", re.I),
    re.compile(r"\b(change|switch)\s+it\s*(up)?\b", re.I),
    re.compile(r"\btry\s+(again|something\s+else|another)\b", re.I),
    re.compile(r"\bgive\s+me\s+(something|another|a\s+different)\b", re.I),
    re.compile(r"\bshow\s+me\s+(another|something|a\s+different)\b", re.I),
    re.compile(r"\bdon'?t\s+like\b", re.I),
    re.compile(r"\bregenerate\b", re.I),
    re.compile(r"\bre-?do\b", re.I),
    re.compile(r"\bone\s+more\b", re.I),
    re.compile(r"\bnot\s+really\s+(feeling|into)\s+(it|this)\b", re.I),
    re.compile(r"\bgive\s+me\s+a\s+different\b", re.I),
]

# ── Color preference signal ────────────────────────────────────────────────────
# A small set of color words, matched as standalone words (not substrings),
# so "something blue" or "in navy" is caught but "blueprint" is not.
_COLOR_WORDS: list[str] = [
    "black", "white", "off-white", "cream", "beige", "tan", "camel", "sand",
    "charcoal", "gray", "grey", "silver", "navy", "blue", "denim", "baby blue",
    "teal", "cyan", "brown", "olive", "green", "forest", "sage", "emerald",
    "mint", "red", "maroon", "burgundy", "coral", "orange", "rust", "pink",
    "rose", "purple", "lavender", "yellow", "mustard", "gold", "peach",
]

_COLOR_PATTERN = re.compile(
    r"\b(" + "|".join(re.escape(c) for c in _COLOR_WORDS) + r")\b",
    re.I,
)


def is_alternative_request(text: str) -> bool:
    """Return True if the message reads as a request for a different outfit."""
    if not text:
        return False
    return any(p.search(text) for p in _ALTERNATIVE_PATTERNS)


def extract_color_preference(text: str) -> Optional[str]:
    """Return the first color word mentioned in the message, lowercased, or
    None if no color was mentioned."""
    if not text:
        return None
    m = _COLOR_PATTERN.search(text)
    if not m:
        return None
    return m.group(1).lower()