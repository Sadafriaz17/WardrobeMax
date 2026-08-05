"""Unit tests for the chatbot upgrade modules (no API key required).

Run from ml/chatbot/:

    python test_upgrade.py

Covers:
  * outfit_utils — structured-block parsing + duplicate detection
  * memory — preference accumulation, rolling window, palette persistence
  * palettes — palettes are derived from the actual wardrobe (no invented colors)
  * intent — alternative-request + color-preference detection
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from outfit_utils import (
    parse_outfit_block,
    normalize_outfit,
    outfits_identical,
    outfits_near_identical,
    find_duplicate_index,
)
from memory import (
    empty_conversation_state,
    update_preferences,
    add_message,
    add_outfit,
    set_palette,
    clear_palette,
    to_payload,
    from_payload,
    format_preference_summary,
    format_outfit_history,
)
from palettes import generate_color_palettes, format_palette_prompt
from intent import is_alternative_request, extract_color_preference

PASS = 0
FAIL = 0


def check(name, condition):
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ✓ {name}")
    else:
        FAIL += 1
        print(f"  ✗ {name}")


def test_outfit_utils():
    print("\n[outfit_utils]")
    block = (
        "For your interview I'd go with a crisp white shirt.\n"
        "Top: White shirt\n"
        "Bottom: Black trousers\n"
        "Shoes: Brown dress shoes\n"
        "Accessories: none\n"
        "Why it works: Clean and professional."
    )
    parsed = parse_outfit_block(block)
    check("parses structured block", parsed is not None)
    check("top parsed", parsed and parsed["top"] == "White shirt")
    check("bottom parsed", parsed and parsed["bottom"] == "Black trousers")
    check("shoes parsed", parsed and parsed["shoes"] == "Brown dress shoes")
    check("accessory none -> None", parsed and parsed["accessory"] is None)

    check("no block -> None", parse_outfit_block("just some text") is None)

    a = {"top": "1", "bottom": "2", "shoes": "3", "accessory": "4"}
    b = {"top": "1", "bottom": "2", "shoes": "3", "accessory": "4"}
    c = {"top": "5", "bottom": "6", "shoes": "3", "accessory": "4"}
    d = {"top": "1", "bottom": "2", "shoes": "3", "accessory": "9"}
    check("identical", outfits_identical(a, b))
    check("not identical", not outfits_identical(a, c))
    check("near-identical (3/4)", outfits_near_identical(a, d))
    check("not near-identical (2/4)", not outfits_near_identical(a, c))
    check("find_duplicate_index finds", find_duplicate_index(d, [a]) == 0)
    check("find_duplicate_index none", find_duplicate_index(c, [a]) is None)


def test_memory():
    print("\n[memory]")
    state = empty_conversation_state()
    state = update_preferences(state, {"occasion": "job interview", "weather": "cold"})
    state = update_preferences(state, {"formality": "formal"})
    check("preferences accumulate", state["preferences"]["occasion"] == "job interview")
    check("preferences merge", state["preferences"]["formality"] == "formal")
    check("preference summary", "job interview" in format_preference_summary(state))

    state = add_message(state, "user", "job interview")
    state = add_message(state, "assistant", "Here's an outfit.")
    check("messages recorded", len(state["messages"]) == 2)

    state = add_outfit(state, {"top": "1", "bottom": "2", "shoes": "3", "accessory": None})
    check("outfit recorded", len(state["outfits"]) == 1)
    check("outfit history", "Outfit 1" in format_outfit_history(state))

    state = set_palette(state, "neutral", ["white", "black"], ["#F5F0E6", "#1A1A1A"])
    check("palette set", state["palette"]["id"] == "neutral")
    state = clear_palette(state)
    check("palette cleared", state["palette"] is None)

    # Round-trip through payload
    state = set_palette(state, "neutral", ["white", "black"], ["#F5F0E6", "#1A1A1A"])
    payload = to_payload(state)
    restored = from_payload(payload)
    check("payload round-trip", restored["palette"]["id"] == "neutral")
    check("payload round-trip outfits", len(restored["outfits"]) == 1)
    check("payload round-trip messages", len(restored["messages"]) == 2)


def test_palettes():
    print("\n[palettes]")
    wardrobe = [
        {"id": "1", "color": "white", "type": "shirt"},
        {"id": "2", "color": "black", "type": "trousers"},
        {"id": "3", "color": "navy", "type": "blazer"},
        {"id": "4", "color": "brown", "type": "shoes"},
        {"id": "5", "color": "blue", "type": "jeans"},
    ]
    palettes = generate_color_palettes(wardrobe)
    check("palettes generated", len(palettes) > 0)
    ids = {p["id"] for p in palettes}
    check("neutral palette present", "neutral" in ids)
    check("monochrome present", "monochrome" in ids)
    check("cool-blues present", "cool-blues" in ids)

    # Every palette's colors must map to colors actually in the wardrobe.
    wardrobe_colors = {w["color"] for w in wardrobe}
    for p in palettes:
        for color_name in p.get("color_names", []):
            check(f"palette {p['id']} color '{color_name}' in wardrobe",
                  color_name in wardrobe_colors)

    prompt = format_palette_prompt("neutral", ["white", "black"])
    check("palette prompt is hard constraint", "HARD CONSTRAINT" in prompt)
    check("palette prompt lists colors", "white" in prompt and "black" in prompt)


def test_intent():
    print("\n[intent]")
    check("another option", is_alternative_request("show me another option"))
    check("don't like this", is_alternative_request("I don't like this one"))
    check("something different", is_alternative_request("give me something different"))
    check("regenerate", is_alternative_request("regenerate"))
    check("not alternative", not is_alternative_request("job interview"))
    check("not alternative 2", not is_alternative_request("date night"))

    check("color blue", extract_color_preference("something in blue") == "blue")
    check("color navy", extract_color_preference("I want navy") == "navy")
    check("no color", extract_color_preference("job interview") is None)
    check("not substring", extract_color_preference("blueprint") is None)


def main():
    print("WardrobeMax chatbot upgrade tests")
    test_outfit_utils()
    test_memory()
    test_palettes()
    test_intent()
    print(f"\n{PASS} passed, {FAIL} failed")
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    main()