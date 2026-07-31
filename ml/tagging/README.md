# ml/tagging

Owns auto-tagging of clothing photos (type, color, formality, season).

## Function signature to expose

```python
def tag_image(image_bytes: bytes) -> dict:
    """
    Takes raw image bytes for a single clothing photo and returns tags
    matching the WardrobeItem shape (minus id/image_url, which the backend
    fills in): { "type": str, "color": str, "formality": str, "season": str }
    """
```

Output must conform to `/shared/contracts/wardrobe_item.schema.json` (the
`type`, `color`, `formality`, `season` fields specifically — `formality` and
`season` must use the enum values defined there).

Backed by Gemini API (vision) with local Ollama vision model as fallback.

my nanme is huzaifa