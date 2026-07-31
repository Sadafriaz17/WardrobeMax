# ml/tryon

Owns virtual try-on: compositing garment photos onto the user's photo.

## Function signature to expose

```python
def generate_tryon(person_image_url: str, garment_image_urls: list[str]) -> dict:
    """
    Takes the request shape from tryon_api.schema.json and returns the
    response shape: { "result_image_url": str }
    """
```

Input/output must conform to `/shared/contracts/tryon_api.schema.json`.

Backed by CatVTON, self-hosted on Google Colab (free GPU tier), exposed to
the backend via an ngrok tunnel.
