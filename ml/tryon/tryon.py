"""Virtual try-on.

get_tryon_result() picks its implementation based on TRYON_ENDPOINT_URL
(see README.md "Stages" section):

- Unset (default, current state): STAGE A STUB -- calls a public CatVTON
  Hugging Face Space via gradio_client. Throwaway integration plumbing
  whose only job is letting the backend integrate against the real
  /shared/contracts/tryon_api.schema.json contract immediately. Not the
  deployment target.
- Set (after `modal deploy`, see modal_app.py): STAGE B -- posts to our own
  Modal endpoint instead. Either way the function signature is identical,
  so the backend never has to change its calling code between stages.
"""

import base64
import io
import mimetypes
import os
import tempfile
from pathlib import Path

import requests
from dotenv import load_dotenv
from gradio_client import Client, handle_file
from gradio_client.exceptions import AppError
from PIL import Image

load_dotenv()

CATVTON_SPACE = os.environ.get("CATVTON_SPACE", "zhengchong/CatVTON")
REQUEST_TIMEOUT_S = float(os.environ.get("TRYON_TIMEOUT_S", "120"))
NUM_INFERENCE_STEPS = int(os.environ.get("TRYON_INFERENCE_STEPS", "30"))
TRYON_ENDPOINT_URL = os.environ.get("TRYON_ENDPOINT_URL", "").strip()
# Required once TRYON_ENDPOINT_URL is set -- the Modal endpoint rejects
# requests with a 401 if this doesn't match (see modal_app.py's
# catvton-api-key Secret). Added after finding real unattributed traffic
# hitting the previously-unauthenticated public endpoint.
TRYON_API_KEY = os.environ.get("TRYON_API_KEY", "").strip()

# The Space only accepts one garment + a garment "slot" per call, and
# multiple garment_image_urls are applied sequentially, each compositing
# onto the previous result. If the caller passes garment_types (see
# _cloth_type_for), each garment's real type picks the correct slot; this
# positional fallback is only used when type info isn't available.
_CLOTH_TYPE_BY_INDEX = ["upper", "lower", "overall"]

# Maps a wardrobe item's free-text `type` field to the Space's cloth_type
# enum. Not exhaustive -- unrecognized types fall back to the positional
# heuristic below, same as when no type is provided at all.
_TYPE_TO_CLOTH_TYPE = {
    "dress": "overall", "gown": "overall", "jumpsuit": "overall",
    "romper": "overall", "onesie": "overall", "overall": "overall",
    "shirt": "upper", "t-shirt": "upper", "tshirt": "upper", "blouse": "upper",
    "sweater": "upper", "blazer": "upper", "jacket": "upper", "top": "upper",
    "hoodie": "upper", "cardigan": "upper", "coat": "upper",
    "jeans": "lower", "trousers": "lower", "pants": "lower", "skirt": "lower",
    "shorts": "lower", "leggings": "lower",
}


def _cloth_type_for(garment_type: str | None, index: int) -> str:
    """Real garment type wins when available and recognized; otherwise
    fall back to the positional upper->lower->overall heuristic."""
    if garment_type:
        mapped = _TYPE_TO_CLOTH_TYPE.get(garment_type.strip().lower())
        if mapped:
            return mapped
    return _CLOTH_TYPE_BY_INDEX[min(index, len(_CLOTH_TYPE_BY_INDEX) - 1)]


def _blank_mask_path(size: tuple) -> str:
    # app.py on the Space does `person_image["layers"][0]` unconditionally,
    # so the ImageEditor payload must include a mask layer even when we
    # want its built-in automasker to run. An all-zero (blank) mask the
    # same size as the person image makes the Space treat it as "no
    # manual mask" and fall back to automasker.
    mask = Image.new("L", size, 0)
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    mask.save(tmp.name)
    return tmp.name


def _run_one(client: Client, person_source: str, cloth_url: str, cloth_type: str, seed: int) -> str:
    """person_source is a URL or a local file path. Returns a local result path."""
    if person_source.startswith(("http://", "https://")):
        person_bytes = requests.get(person_source, timeout=30).content
    else:
        person_bytes = Path(person_source).read_bytes()
    size = Image.open(io.BytesIO(person_bytes)).size

    person_image = {
        "background": handle_file(person_source),
        "layers": [handle_file(_blank_mask_path(size))],
        "composite": None,
        "id": None,
    }

    job = client.submit(
        person_image=person_image,
        cloth_image=handle_file(cloth_url),
        cloth_type=cloth_type,
        num_inference_steps=NUM_INFERENCE_STEPS,
        guidance_scale=2.5,
        seed=seed,
        show_type="result only",
        api_name="/submit_function",
    )
    return job.result(timeout=REQUEST_TIMEOUT_S)


def _to_data_uri(local_path: str) -> str:
    mime, _ = mimetypes.guess_type(local_path)
    mime = mime or "image/webp"
    encoded = base64.b64encode(Path(local_path).read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def get_tryon_result(
    person_image_url: str,
    garment_image_urls: list[str],
    garment_types: list[str] | None = None,
) -> dict:
    """
    Takes the request shape from /shared/contracts/tryon_api.schema.json and
    returns the response shape: {"result_image_url": str}.

    garment_types is an optional parallel list (same length/order as
    garment_image_urls) of each garment's wardrobe `type` (e.g. "dress",
    "shirt", "jeans") -- not part of the published JSON contract, which only
    carries image URLs, but callers that have this info (the backend
    already looks up each wardrobe item to resolve its image_url) should
    pass it so the correct body region is targeted per garment instead of
    guessing by list position. Omit it (or pass None/a shorter list) and
    the positional upper->lower->overall heuristic applies as before --
    fully backward compatible.

    Dispatches to the Modal endpoint (Stage B) if TRYON_ENDPOINT_URL is set
    in the environment, otherwise falls back to the public-Space stub
    (Stage A). See module docstring and README.md "Stages".

    Raises RuntimeError with a clear, distinguishable message on timeout,
    queue/rate-limit, or app errors -- callers should catch RuntimeError
    and can fall back to ml/tryon/fallback_results/ (see FALLBACK.md) for a
    demo.
    """
    if not garment_image_urls:
        raise ValueError("garment_image_urls must not be empty")

    if TRYON_ENDPOINT_URL:
        return _get_tryon_result_modal(person_image_url, garment_image_urls, garment_types)
    return _get_tryon_result_stub(person_image_url, garment_image_urls, garment_types)


def _get_tryon_result_modal(
    person_image_url: str, garment_image_urls: list[str], garment_types: list[str] | None
) -> dict:
    """Stage B: POST to our deployed Modal endpoint."""
    body = {"person_image_url": person_image_url, "garment_image_urls": garment_image_urls}
    if garment_types:
        body["garment_types"] = garment_types
    if not TRYON_API_KEY:
        raise RuntimeError(
            "TRYON_ENDPOINT_URL is set but TRYON_API_KEY is not -- the Modal "
            "endpoint requires it (see .env.example). Get the value from "
            "`modal secret list` / whoever holds the catvton-api-key secret."
        )
    try:
        response = requests.post(
            TRYON_ENDPOINT_URL,
            json=body,
            headers={"X-API-Key": TRYON_API_KEY},
            timeout=REQUEST_TIMEOUT_S,
        )
        response.raise_for_status()
    except requests.Timeout as exc:
        raise RuntimeError(
            f"Modal try-on endpoint timed out after {REQUEST_TIMEOUT_S}s. "
            "If this is a cold start, retry once -- see README.md for "
            "measured cold-start latency. Otherwise fall back to "
            "fallback_results/."
        ) from exc
    except requests.HTTPError as exc:
        if exc.response is not None and exc.response.status_code == 401:
            raise RuntimeError(
                "Modal try-on endpoint rejected the request (401) -- "
                "TRYON_API_KEY doesn't match the catvton-api-key Secret. "
                "Check .env against `modal secret list`."
            ) from exc
        raise RuntimeError(f"Modal try-on endpoint request failed: {exc}") from exc
    except requests.RequestException as exc:
        raise RuntimeError(f"Modal try-on endpoint request failed: {exc}") from exc

    return response.json()


def _get_tryon_result_stub(
    person_image_url: str, garment_image_urls: list[str], garment_types: list[str] | None
) -> dict:
    """Stage A: proxy to the public zhengchong/CatVTON Space. The Space
    returns a local temp file, not a hosted URL, so this stub encodes the
    result as a base64 data: URI rather than standing up storage of its
    own -- callers can use it directly as an <img src> or decode it."""
    client = Client(CATVTON_SPACE)
    person_source = person_image_url
    result_path = None

    for i, cloth_url in enumerate(garment_image_urls):
        garment_type = garment_types[i] if garment_types and i < len(garment_types) else None
        cloth_type = _cloth_type_for(garment_type, i)
        try:
            result_path = _run_one(client, person_source, cloth_url, cloth_type, seed=42)
        except TimeoutError as exc:
            raise RuntimeError(
                f"CatVTON Space timed out after {REQUEST_TIMEOUT_S}s waiting "
                "for a queue slot + inference (the public Space is shared "
                "and can back up). Retry, raise TRYON_TIMEOUT_S, or fall "
                "back to fallback_results/."
            ) from exc
        except AppError as exc:
            raise RuntimeError(
                f"CatVTON Space rejected the request -- possibly a GPU "
                f"quota/rate limit on the free public Space. Original "
                f"error: {exc}"
            ) from exc
        except requests.RequestException as exc:
            raise RuntimeError(f"Network error reaching the CatVTON Space: {exc}") from exc
        person_source = result_path  # chain: next garment composites onto this result

    return {"result_image_url": _to_data_uri(result_path)}
