"""Color palette generation derived from the user's actual wardrobe.

Every palette returned by :func:`generate_color_palettes` is a real analysis
of the colors present in the user's wardrobe catalog — never invented colors.
Palette selection is then passed back into the outfit prompt as a hard
constraint (only items whose color falls within (or reasonably complements)
the chosen palette may be picked).
"""

from collections import Counter
from typing import Optional

# ── Color-name → hex map ───────────────────────────────────────────────────────
# Concrete color names as they appear in the wardrobe `color` field (the
# tagging pipeline emits simple names like "white", "navy", "beige").
COLOR_HEX: dict[str, str] = {
    "white": "#F5F0E6",
    "off-white": "#F5F0E6",
    "cream": "#F5F0E6",
    "beige": "#D9CBB8",
    "tan": "#C8A96A",
    "camel": "#B08968",
    "sand": "#D2B48C",
    "black": "#1A1A1A",
    "charcoal": "#3E3A39",
    "gray": "#8B8B8B",
    "grey": "#8B8B8B",
    "silver": "#C0C0C0",
    "navy": "#1F2A44",
    "blue": "#3B6EA5",
    "denim": "#4A6B8A",
    "baby blue": "#89CFF0",
    "teal": "#0F766E",
    "cyan": "#00BCD4",
    "brown": "#6B4F3A",
    "olive": "#6B7A3F",
    "green": "#4C7A3D",
    "forest": "#2D5A27",
    "sage": "#9CAF88",
    "emerald": "#50C878",
    "mint": "#A8E4A0",
    "red": "#C0392B",
    "maroon": "#800000",
    "burgundy": "#7B1E3B",
    "coral": "#E76F51",
    "orange": "#E67E22",
    "rust": "#A9744F",
    "pink": "#F4A6B8",
    "rose": "#E8A0BF",
    "purple": "#7D5BA6",
    "lavender": "#C9B1E4",
    "yellow": "#F4D03F",
    "mustard": "#D4A017",
    "gold": "#D4AF37",
    "peach": "#FFCBA4",
}

# ── Palette definitions: (id, display name, color families) ───────────────────
# Each family is a set of normalized color names (lowercase, stripped) that
# belong to that palette. A palette is only offered if at least one wardrobe
# item actually matches it.
PALETTE_DEFINITIONS: list[tuple[str, str, set[str]]] = [
    (
        "neutral",
        "Neutral Tones",
        {"white", "off-white", "cream", "beige", "tan", "camel", "sand",
         "black", "charcoal", "gray", "grey", "silver", "navy", "brown"},
    ),
    (
        "earthy",
        "Earthy Warm",
        {"brown", "beige", "tan", "camel", "sand", "olive", "rust", "mustard",
         "coral", "terracotta"},
    ),
    (
        "monochrome",
        "Monochrome Black & White",
        {"black", "white", "off-white", "charcoal", "gray", "grey", "silver"},
    ),
    (
        "cool-blues",
        "Cool Blues",
        {"blue", "navy", "denim", "teal", "cyan", "baby blue"},
    ),
    (
        "warm-tones",
        "Warm Reds & Corals",
        {"red", "maroon", "burgundy", "coral", "orange", "rust", "pink",
         "rose", "peach"},
    ),
    (
        "greens",
        "Greens",
        {"green", "forest", "olive", "sage", "emerald", "mint"},
    ),
    (
        "pastels",
        "Pastels",
        {"pink", "rose", "lavender", "cream", "peach", "mint", "baby blue"},
    ),
]

# Colors that harmonize with each palette even if not a direct family member
# (used only as a "suggested complements" hint, never as an excuse to pick
# unrelated colors — the model only picks items present in the wardrobe).
_COMPLEMENT_FAMILIES: dict[str, set[str]] = {
    "neutral": {"white", "off-white", "black", "charcoal", "navy", "tan"},
    "earthy": {"brown", "beige", "cream", "olive", "rust", "camel"},
    "monochrome": {"black", "white", "off-white", "charcoal", "gray", "grey"},
    "cool-blues": {"blue", "navy", "denim", "teal", "white", "charcoal"},
    "warm-tones": {"red", "coral", "orange", "rust", "cream", "brown"},
    "greens": {"green", "olive", "sage", "forest", "beige", "brown"},
    "pastels": {"pink", "lavender", "cream", "peach", "mint", "white"},
}

_PALETTE_INDEX: dict[str, str] = {}

# Build a normalized color → palette id lookup once at import time.
for _pid, _name, _families in PALETTE_DEFINITIONS:
    for _color in _families:
        if _color not in _PALETTE_INDEX:
            _PALETTE_INDEX[_color] = _pid


def normalize_color(color: Optional[str]) -> str:
    """Lowercase + strip a catalog color value. Empty strings become ''."""
    if not color:
        return ""
    return str(color).strip().lower()


def color_to_hex(color: str) -> str:
    """Return a hex value for a normalized color name, with sensible
    fallbacks so palette swatches never end up blank."""
    normalized = normalize_color(color)
    if normalized in COLOR_HEX:
        return COLOR_HEX[normalized]
    # Fall back to a hash-derived muted tone so unknown colors still render.
    return "#9AA5B1"


def palette_id_for_color(color: str) -> Optional[str]:
    """Return the first palette id that owns this normalized color, or None."""
    return _PALETTE_INDEX.get(normalize_color(color))


def generate_color_palettes(wardrobe: list[dict]) -> list[dict]:
    """Analyze the user's wardrobe and return 1–N palettes that are actually
    achievable from the available items.

    Each item may be a dict with a ``color`` key (wardrobe item) — the same
    shape returned by ``/api/wardrobe`` and ``ml_stubs``. Colors not found in
    any palette family are ignored (they can't map to a known swatch).

    Returns a list of:
        {"id": str, "name": str, "colors": [hex, ...], "color_names": [str, ...]}
    ordered by number of matching wardrobe items (most achievable first).
    """
    color_counts: Counter[str] = Counter()
    for item in wardrobe:
        color = normalize_color(item.get("color"))
        if color:
            color_counts[color] += 1

    palettes: list[dict] = []
    for pid, name, families in PALETTE_DEFINITIONS:
        matching_colors = sorted(c for c in color_counts if c in families)
        if not matching_colors:
            continue
        count = sum(color_counts[c] for c in matching_colors)
        palettes.append({
            "id": pid,
            "name": name,
            "colors": [color_to_hex(c) for c in matching_colors],
            "color_names": matching_colors,
            "item_count": count,
        })

    # Most achievable first — the frontend renders these as selectable chips.
    palettes.sort(key=lambda p: p["item_count"], reverse=True)
    return palettes


def format_palette_prompt(palette_id: str, palette_colors: Optional[list[str]] = None) -> str:
    """Build a hard-constraint instruction block for the outfit prompt.

    ``palette_colors`` is the list of normalized color *names* from the
    selected palette (the backend stores what was actually shown to the user
    so nothing is inferred later).
    """
    colors = ", ".join(palette_colors) if palette_colors else ""
    return (
        f"\n\nSELECTED COLOR PALETTE (HARD CONSTRAINT):\n"
        f"Palette id: {palette_id}\n"
        f"Palette colors: {colors}\n"
        f"Every Top/Bottom/Shoes/Accessory you pick MUST have a color within "
        f"the palette colors listed above (or a color that reasonably "
        f"complements them). Do not pick items outside this palette. If there "
        f"are not enough wardrobe items in this palette to fill every slot, "
        f"say so plainly in your reasoning and pick the closest complementary "
        f"colors from the wardrobe — never silently substitute an unrelated "
        f"color. If even that is impossible, leave the slot null and explain why."
    )