"""
test_tagging.py — manual accuracy check for tag_image().

Not a pytest/unit-test suite (no ground truth labels are asserted) — this is
a quick, readable script for eyeballing accuracy across a batch of real
photos before handing the function off to backend.

Usage
-----
1. Put 8-10 varied clothing photos in ./samples/  (different types, colors,
   lighting — see the checklist printed below).
2. Copy .env.example to .env and set GEMINI_API_KEY.
3. From the /ml/tagging folder, run:

       python test_tagging.py

   It will tag every image in ./samples/ and print a table of results plus
   a short summary (how many used Gemini vs. fell back to Ollama, how many
   fields came back "unknown").

You can also point it at specific files/URLs by editing SAMPLE_OVERRIDES
below, e.g. if you'd rather test against URLs than local files.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

from tag_image import tag_image, ALLOWED_TYPES, ALLOWED_COLORS, ALLOWED_FORMALITY, ALLOWED_SEASON, UNKNOWN

SAMPLES_DIR = Path(__file__).parent / "samples"

# Optional: list specific paths/URLs here instead of using everything in
# ./samples/. Leave empty to auto-discover images in SAMPLES_DIR.
SAMPLE_OVERRIDES: list[str] = [
    # "samples/blue_denim_jacket.jpg",
    # "https://example.com/some-shoe-photo.jpg",
]

CHECKLIST = """
Before running, make sure your ./samples/ folder covers a varied set, e.g.:
  1. A plain t-shirt (bright color, good lighting)
  2. A pair of jeans / pants
  3. A formal dress shirt / blouse
  4. A hoodie or sweater
  5. A dress or skirt
  6. A pair of shoes (sneakers, formal, or sandals)
  7. A jacket or coat (winter item)
  8. Something in low / warm indoor lighting
  9. Something in bright outdoor / natural light
  10. A patterned or multicolor item
"""

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


def discover_samples() -> list[str]:
    if SAMPLE_OVERRIDES:
        return SAMPLE_OVERRIDES
    if not SAMPLES_DIR.exists():
        return []
    return sorted(
        str(p) for p in SAMPLES_DIR.iterdir()
        if p.suffix.lower() in IMAGE_EXTENSIONS
    )


def run() -> None:
    samples = discover_samples()

    if not samples:
        print(CHECKLIST)
        print(f"No images found in {SAMPLES_DIR}. Add some sample photos and re-run.")
        sys.exit(1)

    print(f"Tagging {len(samples)} image(s)...\n")

    results = []
    unknown_count = 0
    error_count = 0

    for path in samples:
        start = time.time()
        try:
            tags = tag_image(path)
            elapsed = time.time() - start
            unknowns_here = sum(1 for v in tags.values() if v == UNKNOWN)
            unknown_count += unknowns_here
            results.append((path, tags, elapsed, None))
        except Exception as exc:  # noqa: BLE001
            error_count += 1
            results.append((path, None, time.time() - start, exc))

    # --- print results table -------------------------------------------------
    name_width = max(len(Path(p).name) for p, *_ in results)
    print(f"{'file'.ljust(name_width)}  {'type':<12} {'color':<12} {'formality':<12} {'season':<10} time")
    print("-" * (name_width + 55))
    for path, tags, elapsed, error in results:
        name = Path(path).name.ljust(name_width)
        if error is not None:
            print(f"{name}  ERROR: {error}")
            continue
        print(
            f"{name}  {tags['type']:<12} {tags['color']:<12} "
            f"{tags['formality']:<12} {tags['season']:<10} {elapsed:.1f}s"
        )

    # --- summary ---------------------------------------------------------
    print("\nSummary")
    print(f"  Images tested:     {len(samples)}")
    print(f"  Failed completely: {error_count}")
    print(f"  'unknown' fields:  {unknown_count} (across all images/fields)")
    print("\nAllowed value sets currently in use (edit tag_image.py to match")
    print("the real /shared/contracts/wardrobe_item.schema.json enums):")
    print(f"  type:      {ALLOWED_TYPES}")
    print(f"  color:     {ALLOWED_COLORS}")
    print(f"  formality: {ALLOWED_FORMALITY}")
    print(f"  season:    {ALLOWED_SEASON}")


if __name__ == "__main__":
    run()