# ml/chatbot

Owns the occasion-aware outfit recommendation chatbot (tool-calling against
the wardrobe).

## Function signature to expose

```python
def recommend_outfit(occasion: str, wardrobe: list[dict]) -> dict:
    """
    Takes the occasion string and the current wardrobe (list of items
    matching wardrobe_item.schema.json) and returns a recommendation
    matching chatbot_response.schema.json:
    {
      "occasion": str,
      "outfit": {"top": str | None, "bottom": str | None,
                 "shoes": str | None, "accessory": str | None},
      "reasoning": str
    }
    """
```

Output must conform to `/shared/contracts/chatbot_response.schema.json`.
`outfit` values are wardrobe item ids (or null) — this function is
responsible for the tool-calling logic that queries the wardrobe and picks
the combination.

Backed by Gemini API (tool-calling) with local Ollama model as fallback.
