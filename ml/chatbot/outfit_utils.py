"""Shared outfit parsing & duplicate-detection helpers.

This module is the single source of truth for converting between the two
representations of an outfit:

* **Structured block** — the human-readable text the model emits in its
  response ("Top: <item>", "Bottom: <item>", ...). Parsed for the frontend
  card render and for server-side duplicate detection.
* **Structured dict** — ``{"top": id|None, "bottom": id|None, "shoes":
  id|None, "accessory": id|None}`` (the API contract).

Keeping parse logic here (and nowhere else) guarantees the rendering path
and the duplicate-check path never drift out of sync.
"""

import re
from typing import Optional

# Fields in canonical order, matching the API contract.
SLOTS: list[str] = ["top", "bottom", "shoes", "accessory"]

# Label accepted in the structured response block (case-insensitive).
_LABEL_TO_SLOT: dict[str, str] = {
    "top": "top",
    "bottom": "bottom",
    "shoes": "shoes",
    "accessory": "accessory",
    "accessories": "accessory",
}

# Matches "Top: <value>", "Top:<value>", with optional ** markdown bold.
_BLOCK_LINE = re.compile(r"^\s*\*{0,2}(?P<label>Top|Bottom|Shoes|Accessor(?:y|ies))\*{0,2}\s*:\s*(?P<value>.+?)\s*$", re.I)


def parse_outfit_block(text: str) -> Optional[dict]:
    """Parse a structured outfit block from free-text model output.

    Returns a dict like ``{"top": str|None, "bottom": str|None, "shoes":
    str|None, "accessory": str|None}`` where each value is the item text
    after the label (e.g. "White shirt"), or ``None`` if the text has no
    parseable structured block at all.

    Only labels present in the text are set; absent slots default to None.
    """
    if not text:
        return None

    result: dict[str, Optional[str]] = {slot: None for slot in SLOTS}
    found = False
    for line in text.splitlines():
        m = _BLOCK_LINE.match(line)
        if not m:
            continue
        found = True
        slot = _LABEL_TO_SLOT.get(m.group("label").lower())
        value = m.group("value").strip()
        # Strip markdown bold remnants.
        value = value.replace("**", "").strip()
        if slot and value and value.lower() not in ("none", "null", "n/a", "—", "-"):
            result[slot] = value
    return result if found else None


def normalize_outfit(outfit: dict) -> dict:
    """Return a copy of an outfit dict with only known slots, None for
    missing slots, and None for empty-string values."""
    normalized = {slot: (outfit.get(slot) or None) for slot in SLOTS}
    return normalized


def outfit_item_set(outfit: dict) -> frozenset:
    """Return the set of non-None item identifiers in an outfit.

    Used for duplicate comparison: two outfits are exact duplicates if their
    item sets are equal.
    """
    return frozenset(v for v in outfit.values() if v)


def outfits_identical(a: dict, b: dict) -> bool:
    """True if two outfits use exactly the same item ids."""
    return outfit_item_set(a) == outfit_item_set(b)


def outfits_near_identical(a: dict, b: dict, match_threshold: int = 3) -> bool:
    """True if two outfits share at least ``match_threshold`` items.

    Default 3 of the 4 slots — so changing only the accessory does NOT count
    as a genuinely different outfit (per the product requirement that a
    regeneration must change at least Top and/or Bottom).
    """
    overlap = len(outfit_item_set(a) & outfit_item_set(b))
    return overlap >= match_threshold


def find_duplicate_index(new_outfit: dict, previous_outfits: list[dict], threshold: int = 3) -> Optional[int]:
    """Return the index (into ``previous_outfits``) of the first outfit that
    is identical or near-identical to ``new_outfit``, or None."""
    for i, prev in enumerate(previous_outfits):
        if outfits_identical(new_outfit, prev) or outfits_near_identical(new_outfit, prev, threshold):
            return i
    return None