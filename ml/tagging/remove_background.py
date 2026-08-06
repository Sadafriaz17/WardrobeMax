"""
remove_background.py — Product-style background cutout for wardrobe photos.

Runs once at upload time, before tag_image() -- see backend/app/main.py's
upload_wardrobe_item. Turns a raw phone photo (garment on a person, on a
bed, in a mirror, whatever) into an isolated cutout on a transparent
background, closer to a catalog/product shot. This is also what gets stored
as the item's image_url and later fed to ml/tryon as the garment image --
CatVTON is trained on flat/ghost-mannequin garment shots, so a busy source
photo is a plausible contributor to the garment getting altered during
try-on, not just a cosmetic closet-grid improvement.

Public API:

    from remove_background import remove_background
    cutout_bytes = remove_background(image_bytes)
    # -> PNG bytes, transparent background, same dimensions as the input

Uses rembg (U^2-Net, local, open-source, MIT-licensed) -- no API key, no
external service, same "own the model locally" posture as ml/tagging's own
Ollama fallback. The first call in a fresh environment downloads model
weights (~176MB) from GitHub releases and caches them under ~/.u2net;
every call after that runs fully offline.
"""

from __future__ import annotations

import io

from PIL import Image

# rembg.remove() builds a fresh onnxruntime inference session (loading the
# model off disk into memory) on every call unless one is passed in -- with
# no caching that means every single upload pays that reload cost again.
# Load it once, lazily, and reuse it for the life of this process, same
# "warm once, reuse" idea as ml/tryon/modal_app.py's @modal.enter().
_session = None


def _get_session():
    global _session
    if _session is None:
        from rembg import new_session

        _session = new_session()
    return _session


def remove_background(image_bytes: bytes) -> bytes:
    """
    Strips the background from a clothing photo.

    Always returns valid PNG bytes. If the cutout itself fails for any
    reason (corrupt upload, unsupported format, rembg's model unreachable),
    falls back to the original image re-encoded as PNG rather than raising
    -- this is a quality/cosmetic step, not something that should block an
    otherwise-successful wardrobe upload, and callers (main.py) can assume
    "image/png" content-type either way.
    """
    try:
        from rembg import remove

        return remove(image_bytes, session=_get_session())
    except Exception:  # noqa: BLE001 - see fallback rationale in the docstring
        image = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        return buf.getvalue()


if __name__ == "__main__":
    # Quick manual smoke test: `python remove_background.py in.jpg out.png`
    import sys

    if len(sys.argv) != 3:
        print("Usage: python remove_background.py <input_image> <output_png>")
        sys.exit(1)

    with open(sys.argv[1], "rb") as f:
        result = remove_background(f.read())
    with open(sys.argv[2], "wb") as f:
        f.write(result)
    print(f"Wrote {sys.argv[2]}")
