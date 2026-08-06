import base64
import io
import json
import logging
import mimetypes
import os
import uuid
from datetime import datetime
from typing import List, Optional

import numpy as np
import requests
from fastapi import FastAPI, Depends, HTTPException, status, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from PIL import Image

from app import schemas
from app import auth as auth_utils
from app import ml_stubs
from app import queue_publisher

# Sync fallback for try-on, kept only until the worker path (backend/worker.py)
# is proven in production -- then this flag and the branch it guards get
# deleted. Default (unset/anything other than "1") is the new async path.
SYNC_TRYON = os.environ.get("SYNC_TRYON") == "1"

# Conversation-memory helpers (ml/chatbot). These are pure functions over the
# per-session state dict — see ml/chatbot/memory.py for the state shape.
# `from app import ml_stubs` above inserts ml/chatbot onto sys.path when the
# backend process starts (see ml_stubs._REPO_ROOT), so this import resolves to
# ml/chatbot/memory.py.
from memory import (  # type: ignore
    empty_conversation_state,
    from_payload,
    to_payload,
    update_preferences,
    add_message,
    add_outfit,
    apply_message_update,
    set_palette,
    clear_palette,
    extract_preferences_from_text,
)

log = logging.getLogger(__name__)

app = FastAPI(
    title="WardrobeMax API",
    description="Backend service for WardrobeMax smart wardrobe & AI stylist.",
    version="1.0.0"
)

# Enable CORS for frontend integration.
# NOTE: allow_origins=["*"] with allow_credentials=True is invalid per the
# CORS spec — browsers reject the wildcard when credentials are allowed, and
# Starlette silently omits the Access-Control-Allow-Origin header entirely,
# which surfaces as "No 'Access-Control-Allow-Origin' header" in the browser.
# Use an explicit origin list instead.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",   # Vite dev server
        "http://127.0.0.1:5173",   # Vite dev server (IP form)
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Starlette's CORSMiddleware only attaches CORS headers to responses that
# complete normally. When an endpoint raises an unhandled exception, the
# default 500 response is sent WITHOUT the Access-Control-Allow-Origin header,
# so the browser reports it as a CORS failure and the real error is hidden.
# This handler re-attaches the CORS headers to error responses so the actual
# status/detail (e.g. a 500 from a bad query) is visible in the browser.
@app.exception_handler(Exception)
async def cors_safe_exception_handler(request: Request, exc: Exception):
    origin = request.headers.get("origin")
    headers = {}
    if origin in {"http://localhost:5173", "http://127.0.0.1:5173"}:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Vary"] = "Origin"
        headers["Access-Control-Allow-Credentials"] = "true"
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": f"Internal server error: {exc}"},
        headers=headers,
    )


_STORAGE_BUCKET = "wardrobe-images"


def _upload_to_storage(current: auth_utils.CurrentUser, file_bytes: bytes, filename: str, content_type: str) -> str:
    """Upload a file to the wardrobe-images Supabase Storage bucket, under
    this user's own folder (required by backend/supabase/storage_setup.sql's
    policies, which check the folder name against auth.uid()), and return
    its public URL."""
    ext = os.path.splitext(filename or "")[1] or ".jpg"
    path = f"{current.profile['id']}/{uuid.uuid4().hex}{ext}"
    resolved_content_type = content_type or mimetypes.guess_type(path)[0] or "application/octet-stream"
    try:
        current.db.storage.from_(_STORAGE_BUCKET).upload(
            path, file_bytes, {"content-type": resolved_content_type}
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to upload image to Supabase Storage: {e}",
        )
    return current.db.storage.from_(_STORAGE_BUCKET).get_public_url(path)


def _persist_tryon_result(current: auth_utils.CurrentUser, result_image_url: str) -> str:
    """ml/tryon (both the Stage A stub and the live Modal Stage B deployment)
    returns results as a base64 data: URI, not a hosted URL -- a shortcut
    from before Supabase Storage was wired up. Storing that directly in
    tryon_requests.result_image_url balloons every history page load
    (each encoded PNG is ~1MB of text), so upload it to Storage like
    every other image in the app and keep just the URL."""
    if not result_image_url.startswith("data:"):
        return result_image_url
    header, _, encoded = result_image_url.partition(",")
    content_type = header.removeprefix("data:").split(";")[0] or "image/png"
    file_bytes = base64.b64decode(encoded)
    return _upload_to_storage(current, file_bytes, "result.png", content_type)


# =============================================================================
# Conversation-state helpers
# -----------------------------------------------------------------------------
# The per-session memory (accumulated preferences, structured outfit history,
# rolling message window, selected palette) is persisted as a JSON blob on the
# chat_sessions row via the additive ``conversation_state`` column (see
# docs/chatbot-upgrade-migration.sql). RLS scopes queries to the caller's own
# rows, so state can never leak across users. To stay backwards-compatible
# with deployments where the migration hasn't run yet, both helpers tolerate a
# missing column (treated as empty state / no-op write).
# =============================================================================

def _safe_get_session_state(current: auth_utils.CurrentUser, session_id: str) -> dict:
    """Load and deserialize the session's conversation_state JSON blob.

    Returns an empty state dict if the column doesn't exist yet, if the JSON
    is malformed, or if the session row has no state saved.
    """
    try:
        res = (
            current.db.table("chat_sessions")
            .select("conversation_state")
            .eq("id", session_id)
            .execute()
        )
    except Exception:
        # Column doesn't exist yet (migration not applied) -> empty state.
        return empty_conversation_state()
    if not res.data:
        return empty_conversation_state()
    raw = res.data[0].get("conversation_state")
    if not raw:
        return empty_conversation_state()
    try:
        payload = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, json.JSONDecodeError):
        return empty_conversation_state()
    return from_payload(payload)


def _safe_persist_session_state(current: auth_utils.CurrentUser, session_id: str, state: dict) -> None:
    """Serialize the session's conversation_state and write it back. Swallows
    errors if the migration column doesn't exist yet (state then lives only in
    the client's request payloads, same as before the upgrade)."""
    try:
        current.db.table("chat_sessions").update(
            {"conversation_state": json.dumps(to_payload(state))}
        ).eq("id", session_id).execute()
    except Exception:
        pass


def _resolve_session(current: auth_utils.CurrentUser, session_id: Optional[str]) -> str:
    """Reuse the caller's session if provided and owned, otherwise create a
    new chat_sessions row. Returns the session id."""
    if session_id:
        sess_res = current.db.table("chat_sessions").select("id").eq("id", session_id).execute()
        if not sess_res.data:
            raise HTTPException(status_code=404, detail="Chat session not found")
        return session_id
    sess_res = current.db.table("chat_sessions").insert({"user_id": current.profile["id"]}).execute()
    return sess_res.data[0]["id"]


def _image_embedding(image_bytes: bytes) -> np.ndarray:
    """Simple handcrafted embedding: downscale to 16x16 RGB, flatten,
    L2-normalize. No model/download needed -- captures dominant color and
    coarse shape/layout, enough to power "find similar items" for a small
    demo wardrobe (see docs/... discussion on why this project doesn't use
    learned embeddings elsewhere -- this is the one case they're the right
    tool, scoped to what's feasible without a model download)."""
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB").resize((16, 16))
    vec = np.asarray(img, dtype=np.float32).flatten()
    return vec / (np.linalg.norm(vec) or 1.0)


def _load_wardrobe(current: auth_utils.CurrentUser) -> list[dict]:
    """Fetch the user's wardrobe items in the compact dict shape the LLM
    expects (id/type/color/formality/season)."""
    items_res = current.db.table("wardrobe_items").select("*").execute()
    return [
        {"id": i["id"], "type": i["type"], "color": i["color"],
         "formality": i["formality"], "season": i["season"]}
        for i in items_res.data
    ]


def _log_messages(current: auth_utils.CurrentUser, session_id: str, user_text: str, assistant_text: str) -> None:
    """Persist both sides of a turn to chat_messages (for history view)."""
    current.db.table("chat_messages").insert([
        {"session_id": session_id, "sender": "user", "message": user_text},
        {"session_id": session_id, "sender": "assistant", "message": assistant_text},
    ]).execute()


def _persist_recommendation(
    current: auth_utils.CurrentUser,
    session_id: str,
    result: dict,
) -> str:
    """Create a stylist_recommendations row + its recommendation_items rows.
    Returns the recommendation id."""
    rec_payload = {
        "session_id": session_id,
        "user_id": current.profile["id"],
        "reasoning": result["reasoning"],
    }
    rec_res = current.db.table("stylist_recommendations").insert(rec_payload).execute()
    rec = rec_res.data[0]

    item_rows = [
        {"recommendation_id": rec["id"], "wardrobe_item_id": v}
        for v in result["outfit"].values() if v
    ]
    if item_rows:
        current.db.table("recommendation_items").insert(item_rows).execute()
    return rec["id"]


@app.get("/")
def read_root():
    return {"message": "Welcome to WardrobeMax API"}


@app.get("/api/db-check")
def check_db(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Sanity-check Supabase connectivity by counting the caller's own rows
    (Row Level Security means an authenticated client can only ever see its
    own rows, so this doubles as an RLS smoke test)."""
    items = current.db.table("wardrobe_items").select("id", count="exact").execute()
    outfits = current.db.table("outfits").select("id", count="exact").execute()
    return {
        "status": "success",
        "message": "Successfully connected to Supabase (Postgres)",
        "user_id": current.profile["id"],
        "items_count": items.count,
        "outfits_count": outfits.count,
    }


# ==========================================
# 1. USER ENDPOINTS
# ==========================================

@app.get("/api/users/me", response_model=schemas.UserResponse)
def get_current_user_profile(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Fetch the profile of the currently authenticated user."""
    return current.profile


@app.patch("/api/users/me", response_model=schemas.UserResponse)
def update_current_user_profile(
    payload: schemas.UserUpdate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Edit the authenticated user's own profile (e.g. style_preference for
    the AI Stylist). Only fields present in the request body change."""
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return current.profile
    res = current.db.table("users").update(updates).eq("id", current.profile["id"]).execute()
    return res.data[0]


@app.post("/api/upload")
def upload_generic_image(
    image: UploadFile = File(...),
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Generic image upload — used for the try-on person photo (which has no
    tagging/DB record of its own, unlike wardrobe item uploads).
    Returns { "url": "<public Supabase Storage URL>" }.
    """
    image_bytes = image.file.read()
    url = _upload_to_storage(current, image_bytes, image.filename, image.content_type)
    return {"url": url}


# ==========================================
# 2. WARDROBE ENDPOINTS
# ==========================================

@app.get("/api/wardrobe", response_model=List[schemas.WardrobeItemResponse])
def get_my_wardrobe(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Fetch all wardrobe items belonging to the authenticated user. No
    explicit user_id filter needed -- Row Level Security scopes every query
    on this client to its own rows."""
    res = current.db.table("wardrobe_items").select("*").execute()
    return res.data


# Pixel-embedding cosine similarity alone doesn't separate garment *type* --
# measured on real wardrobe data, a pink blouse scored higher against a blue
# formal shirt (0.86) than an actual matching white formal shirt did (0.80).
# So candidates are filtered to the target's own `type` tag first (garment
# shape is a much stronger similarity signal than raw pixels), and only
# ranked by embedding similarity within that group -- falls back to
# cross-type search if the wardrobe has nothing else of that type. Same-type
# scores run lower on average (garment shape is already controlled for, so
# what's left is mostly color/pattern), hence the two different thresholds.
_SIMILARITY_THRESHOLD_SAME_TYPE = 0.7
_SIMILARITY_THRESHOLD_CROSS_TYPE = 0.85


@app.get("/api/wardrobe/{item_id}/similar", response_model=List[schemas.WardrobeItemResponse])
def get_similar_wardrobe_items(
    item_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Visual similarity search over the caller's own wardrobe (RLS-scoped,
    same as get_my_wardrobe). Embeddings are computed on-the-fly per
    request, not persisted -- fine at this wardrobe scale, see
    _image_embedding()'s docstring for why a learned model isn't used."""
    res = current.db.table("wardrobe_items").select("*").execute()
    items = res.data

    target = next((i for i in items if i["id"] == item_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Wardrobe item not found")

    candidates = [i for i in items if i["id"] != item_id and i.get("status") == "ready"]
    if not candidates or not target.get("image_url"):
        return []

    # Same-type pool gets 3 results (not 2): garment shape is already
    # controlled for, so a 3rd result is still meaningfully "similar," just
    # ranked slightly lower on color/pattern -- unlike the cross-type
    # fallback, where a 3rd result starts pulling in genuinely unrelated
    # garments (see _SIMILARITY_THRESHOLD_CROSS_TYPE's docstring).
    same_type = [i for i in candidates if i.get("type") == target.get("type")]
    if same_type:
        pool, threshold, top_n = same_type, _SIMILARITY_THRESHOLD_SAME_TYPE, 3
    else:
        pool, threshold, top_n = candidates, _SIMILARITY_THRESHOLD_CROSS_TYPE, 2

    try:
        target_vec = _image_embedding(requests.get(target["image_url"], timeout=15).content)
    except Exception as exc:
        # Fail loud here specifically: if *this* fetch fails, there's no
        # search to run at all, and silently returning [] would be
        # indistinguishable from "genuinely nothing similar" -- a real
        # network blip should surface as an error, not an empty result.
        log.warning("similar-items: failed to fetch target image %s: %s", item_id, exc)
        raise HTTPException(status_code=502, detail="Could not load this item's image to compare -- check your connection and try again.")

    scored = []
    skipped = 0
    for item in pool:
        try:
            vec = _image_embedding(requests.get(item["image_url"], timeout=15).content)
        except Exception as exc:
            # A single broken/unreachable candidate image shouldn't fail the
            # whole search -- but log it, so "no similar items" caused by a
            # network blip is diagnosable instead of looking identical to
            # "genuinely nothing similar in this wardrobe."
            log.warning("similar-items: skipping candidate %s, image fetch failed: %s", item["id"], exc)
            skipped += 1
            continue
        similarity = float(np.dot(target_vec, vec))
        scored.append((similarity, item))

    if skipped:
        log.info("similar-items: %d/%d candidates skipped due to fetch failures for item %s", skipped, len(pool), item_id)

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for similarity, item in scored[:top_n] if similarity >= threshold]


@app.post("/api/wardrobe", response_model=schemas.WardrobeItemResponse, status_code=status.HTTP_201_CREATED)
def create_wardrobe_item(
    item: schemas.WardrobeItemCreate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Add a new clothing item to the wardrobe."""
    payload = {**item.model_dump(), "user_id": current.profile["id"]}
    try:
        res = current.db.table("wardrobe_items").insert(payload).execute()
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to create wardrobe item: {e}"
        )
    return res.data[0]


@app.post("/api/wardrobe/upload", response_model=schemas.WardrobeItemResponse, status_code=status.HTTP_201_CREATED)
def upload_wardrobe_item(
    image: UploadFile = File(...),
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Upload a clothing photo.

    Default (async): uploads the raw photo to Storage immediately (fast --
    just a Storage call, not the slow part) as a placeholder image_url,
    inserts a wardrobe_items row with status='processing' and null tag
    fields, publishes to item.jobs, and returns that row right away.
    backend/worker.py:handle_item_job does background-removal (ml_stubs.
    remove_background) + auto-tagging (ml_stubs.tag_image) in the
    background, replaces image_url with the cutout, and flips status to
    'ready' once done. The closet screen polls/refetches (see ClosetScreen
    in App.jsx) until it flips.

    SYNC_TRYON=1 (same flag as the try-on route -- both are "fall back to
    fully inline" during the same transition window, not two separate
    flags) keeps the original fully-inline behavior.
    """
    image_bytes = image.file.read()

    if SYNC_TRYON:
        cutout_bytes = ml_stubs.remove_background(image_bytes)
        image_url = _upload_to_storage(current, cutout_bytes, "cutout.png", "image/png")
        tags = ml_stubs.tag_image(cutout_bytes)
        payload = {
            "user_id": current.profile["id"],
            "image_url": image_url,
            "type": tags["type"],
            "color": tags["color"],
            "formality": tags["formality"],
            "season": tags["season"],
            "status": "ready",
        }
        res = current.db.table("wardrobe_items").insert(payload).execute()
        return res.data[0]

    # -- Async path (default) --
    raw_url = _upload_to_storage(
        current, image_bytes, image.filename or "upload.jpg", image.content_type or "image/jpeg"
    )

    item_row = current.db.table("wardrobe_items").insert({
        "user_id": current.profile["id"],
        "image_url": raw_url,
        "status": "processing",
    }).execute().data[0]

    job_id = str(uuid.uuid4())
    # Wire message: exactly job.schema.json's item_job_message shape.
    wire_message = {
        "job_id": job_id,
        "user_id": current.profile["id"],
        "item_id": item_row["id"],
        "image_url": raw_url,
    }
    current.db.table("jobs").insert({
        "job_id": job_id,
        "user_id": current.profile["id"],
        "type": "item_process",
        "status": "queued",
        "payload": wire_message,
    }).execute()

    queue_publisher.publish_job("item.jobs", wire_message)

    return item_row


@app.patch("/api/wardrobe/{item_id}", response_model=schemas.WardrobeItemResponse)
def update_wardrobe_item(
    item_id: str,
    updates: schemas.WardrobeItemUpdate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Edit fields on an existing wardrobe item (partial update)."""
    changes = updates.model_dump(exclude_unset=True)
    if changes:
        res = current.db.table("wardrobe_items").update(changes).eq("id", item_id).execute()
    else:
        res = current.db.table("wardrobe_items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Wardrobe item not found")
    return res.data[0]


@app.delete("/api/wardrobe/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_wardrobe_item(
    item_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Delete a wardrobe item by its UUID. outfit_items / recommendation_items /
    tryon_request_items reference wardrobe items with ON DELETE CASCADE in
    the Supabase schema (backend/supabase/schema.sql), so the database
    cleans those up automatically -- no manual child-row deletion needed.
    """
    res = current.db.table("wardrobe_items").delete().eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Wardrobe item not found")
    return None


DEFAULT_DAILY_PICK_OCCASION = "everyday wear"


@app.get("/api/wardrobe/todays-pick", response_model=schemas.TodaysPickResponse)
def get_todays_pick(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """
    Hub's 4th doorway. Caches one AI outfit pick per calendar day on the
    caller's own `users` row (today_pick / today_pick_date) so revisiting
    the Hub within the same day never re-calls the LLM -- matches this
    feature's own "today's pick" framing (see docs/todays-pick-migration.sql).

    Reuses the exact same generation step as POST /api/chat/recommend
    (_load_wardrobe + ml_stubs.recommend_outfit) but with a fixed generic
    occasion instead of a user-typed one, and skips chat_sessions /
    stylist_recommendations entirely -- this isn't a chat turn, so none of
    that machinery's session/history semantics apply.
    """
    wardrobe_dicts = _load_wardrobe(current)
    if not wardrobe_dicts:
        # Nothing to pick from yet -- return a friendly empty state and
        # don't touch the cache columns, so the very next item upload
        # makes this endpoint start generating for real, same day.
        return schemas.TodaysPickResponse(
            occasion=DEFAULT_DAILY_PICK_OCCASION,
            outfit=schemas.OutfitPick(),
            reasoning="Add a few pieces to your closet and today's pick will show up here.",
            generated_date=datetime.utcnow().date().isoformat(),
            empty_wardrobe=True,
        )

    today = datetime.utcnow().date().isoformat()
    if current.profile.get("today_pick_date") == today and current.profile.get("today_pick"):
        cached = current.profile["today_pick"]
        return schemas.TodaysPickResponse(
            occasion=cached.get("occasion", DEFAULT_DAILY_PICK_OCCASION),
            outfit=schemas.OutfitPick(**cached.get("outfit", {})),
            reasoning=cached.get("reasoning", ""),
            generated_date=today,
        )

    result = ml_stubs.recommend_outfit(
        DEFAULT_DAILY_PICK_OCCASION,
        wardrobe_dicts,
        style_preference=current.profile.get("style_preference"),
    )

    cache_payload = {"occasion": result["occasion"], "outfit": result["outfit"], "reasoning": result["reasoning"]}
    current.db.table("users").update(
        {"today_pick": cache_payload, "today_pick_date": today}
    ).eq("id", current.profile["id"]).execute()

    return schemas.TodaysPickResponse(
        occasion=result["occasion"],
        outfit=schemas.OutfitPick(**result["outfit"]),
        reasoning=result["reasoning"],
        generated_date=today,
    )


# ==========================================
# 3. OUTFIT ENDPOINTS
# ==========================================

@app.get("/api/outfits", response_model=List[schemas.OutfitResponse])
def get_my_outfits(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Fetch all saved outfits for the authenticated user, with their items embedded."""
    res = current.db.table("outfits").select("*, items:outfit_items(*)").execute()
    return res.data


@app.post("/api/outfits", response_model=schemas.OutfitResponse, status_code=status.HTTP_201_CREATED)
def create_outfit(
    outfit: schemas.OutfitCreate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Create a new outfit with linked wardrobe items."""
    payload = {"user_id": current.profile["id"], "name": outfit.name, "occasion": outfit.occasion}
    outfit_res = current.db.table("outfits").insert(payload).execute()
    db_outfit = outfit_res.data[0]

    inserted_items = []
    if outfit.items:
        items_payload = [
            {"outfit_id": db_outfit["id"], "wardrobe_item_id": item.wardrobe_item_id, "role": item.role}
            for item in outfit.items
        ]
        items_res = current.db.table("outfit_items").insert(items_payload).execute()
        inserted_items = items_res.data

    return {**db_outfit, "items": inserted_items}


# ==========================================
# 4. AI CHAT & STYLIST ENDPOINTS
# ==========================================

@app.post("/api/chat/session", response_model=schemas.ChatSessionResponse, status_code=status.HTTP_201_CREATED)
def start_chat_session(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Start a new AI Stylist chat session."""
    res = current.db.table("chat_sessions").insert({"user_id": current.profile["id"]}).execute()
    return {**res.data[0], "messages": []}


@app.post("/api/chat/message", response_model=schemas.ChatMessageResponse, status_code=status.HTTP_201_CREATED)
def post_chat_message(
    session_id: str,
    message: schemas.ChatMessageCreate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Send a chat message within an existing session."""
    payload = {"session_id": session_id, "sender": message.sender, "message": message.message}
    try:
        # RLS's insert policy checks the parent session's user_id, so this
        # is rejected automatically if session_id doesn't exist or isn't ours.
        res = current.db.table("chat_messages").insert(payload).execute()
    except Exception:
        raise HTTPException(status_code=404, detail="Chat session not found")
    return res.data[0]


@app.post("/api/chat/session/{session_id}/end", response_model=schemas.ChatSessionResponse)
def end_chat_session(
    session_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Mark a chat session as ended by setting ended_at (idempotent)."""
    res = (
        current.db.table("chat_sessions")
        .update({"ended_at": datetime.utcnow().isoformat()})
        .eq("id", session_id)
        .execute()
    )
    if not res.data:
        # RLS's update policy scopes to the caller's own rows, so a
        # foreign/nonexistent id returns zero rows -> 404.
        raise HTTPException(status_code=404, detail="Chat session not found")
    return {**res.data[0], "messages": []}


@app.delete("/api/chat/session/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_chat_session(
    session_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Delete a chat session by its UUID. chat_messages and stylist_recommendations
    reference chat_sessions with ON DELETE CASCADE in the Supabase schema, so
    the database cleans up child rows automatically.

    REST DELETE is idempotent: deleting a row that's already gone (or that
    RLS hides from this user) is a no-op returning 204, not a 404.
    """
    try:
        current.db.table("chat_sessions").delete().eq("id", session_id).execute()
    except Exception:
        # Row doesn't exist, is already deleted, or is hidden by RLS -> no-op.
        pass
    return None


@app.get("/api/chat/sessions", response_model=schemas.ChatSessionsResponse)
def get_chat_sessions(
    limit: int = 20,
    offset: int = 0,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Fetch the authenticated user's chat sessions, most recent first.

    Paginated via limit/offset (limit defaults to 20, capped at 100), matching
    the convention used by /api/tryon/history. RLS scopes every query to the
    caller's own rows. Each session embeds its message count and a short
    preview (the last message's text) so the frontend can render a list
    without fetching every full thread.
    """
    limit = max(1, min(limit, 100))
    offset = max(0, offset)

    res = (
        current.db.table("chat_sessions")
        .select("*, messages:chat_messages(id, message)")
        .order("started_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )

    count_res = (
        current.db.table("chat_sessions")
        .select("id", count="exact")
        .execute()
    )

    items = []
    for sess in res.data:
        messages = sess.get("messages") or []
        # Preview = the last message's text (most recent), or empty if none.
        preview = messages[-1]["message"] if messages else ""
        items.append(
            schemas.ChatSessionSummary(
                id=sess["id"],
                started_at=sess["started_at"],
                ended_at=sess.get("ended_at"),
                message_count=len(messages),
                preview=preview,
            )
        )

    return schemas.ChatSessionsResponse(
        items=items,
        total=count_res.count,
        limit=limit,
        offset=offset,
    )


@app.get("/api/chat/sessions/{session_id}/messages", response_model=List[schemas.ChatMessageItem])
def get_chat_session_messages(
    session_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Fetch all messages in a single chat session, ordered by created_at.

    RLS's select policy on chat_messages checks the parent session's user_id,
    so a session that doesn't exist or belongs to another user returns zero
    rows -- we surface that as a 404 so callers can't probe other users'
    sessions.
    """
    # First verify the session exists and belongs to this user (RLS scopes
    # chat_sessions to the caller's own rows, so a foreign/nonexistent id
    # returns zero rows -> 404). This is separate from the messages query
    # because a valid session with zero messages should return [], not 404.
    sess_res = (
        current.db.table("chat_sessions")
        .select("id")
        .eq("id", session_id)
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=404, detail="Chat session not found")

    # Session exists — fetch its messages (empty list if none yet).
    res = (
        current.db.table("chat_messages")
        .select("*")
        .eq("session_id", session_id)
        .order("created_at", desc=False)
        .execute()
    )

    # For assistant messages, look up the corresponding stylist_recommendation
    # and its recommendation_items (joined to wardrobe_items) so the history
    # view can render the outfit thumbnails alongside the reasoning text.
    # We batch this: one query for all recommendations in this session, then
    # one query for all their items — avoids N+1 per message.
    recs_by_session = {}
    if res.data:
        rec_res = (
            current.db.table("stylist_recommendations")
            .select("id, reasoning")
            .eq("session_id", session_id)
            .execute()
        )
        # Match recommendations to assistant messages by reasoning text (the
        # assistant message stores the same reasoning string).
        rec_by_reasoning = {r["reasoning"]: r["id"] for r in rec_res.data}
        if rec_by_reasoning:
            rec_ids = list(rec_by_reasoning.values())
            ri_res = (
                current.db.table("recommendation_items")
                .select("recommendation_id, wardrobe_item_id, wardrobe_item:wardrobe_items(image_url, type)")
                .in_("recommendation_id", rec_ids)
                .execute()
            )
            for row in ri_res.data:
                wi = row.get("wardrobe_item") or {}
                recs_by_session.setdefault(row["recommendation_id"], []).append(
                    schemas.ChatMessageOutfitItem(
                        wardrobe_item_id=wi.get("id") or row.get("wardrobe_item_id", ""),
                        image_url=wi.get("image_url", ""),
                        label=wi.get("type", ""),
                    )
                )

    items = []
    for msg in res.data:
        outfit = None
        if msg["sender"] == "assistant":
            rec_id = rec_by_reasoning.get(msg["message"]) if rec_by_reasoning else None
            if rec_id:
                outfit = recs_by_session.get(rec_id)
        items.append(
            schemas.ChatMessageItem(
                id=msg["id"],
                sender=msg["sender"],
                message=msg["message"],
                created_at=msg["created_at"],
                outfit=outfit,
            )
        )
    return items


# ── Color palette endpoints (§5) ──────────────────────────────────────────────
# Palette selection is a discrete UI interaction: the frontend fetches
# palettes derived from the user's *actual* wardrobe, renders them as
# selectable swatch chips, and sends the chosen palette id back. The palette
# is then stored in the session's conversation state and treated as a hard
# constraint on every subsequent outfit generation (including regenerations)
# until the user changes or clears it.

@app.post("/api/chat/palettes")
def get_color_palettes(
    payload: schemas.PaletteRequest,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Analyze the user's wardrobe and return the color palettes that are
    actually achievable from it (each palette only includes colors present in
    the catalog — no invented colors). The payload only carries an optional
    session_id so a session needn't exist yet to preview palettes."""
    wardrobe_dicts = _load_wardrobe(current)
    palettes = ml_stubs.generate_color_palettes(wardrobe_dicts)
    return {"palettes": palettes}


@app.post("/api/chat/palettes/select")
def select_color_palette(
    payload: schemas.PaletteSelectRequest,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Persist the user's chosen palette on the conversation state. The
    palette is re-validated against the user's actual wardrobe before being
    stored — color names must map to colors that exist in at least one item —
    so the follow-up outfit generation always has something to match."""
    session_id = _resolve_session(current, payload.session_id)
    state = _safe_get_session_state(current, session_id)

    # Validate palette_id + colors against the real wardrobe.
    wardrobe_dicts = _load_wardrobe(current)
    palettes = ml_stubs.generate_color_palettes(wardrobe_dicts)
    available = {p["id"]: p for p in palettes}
    if payload.palette_id not in available:
        raise HTTPException(status_code=400, detail="Unknown palette id")

    # The palette's color_names come from the wardrobe analysis itself (never
    # from the client) so they're guaranteed to exist in the catalog.
    palette = available[payload.palette_id]
    state = set_palette(
        state,
        palette["id"],
        palette.get("color_names") or [],
        palette.get("colors") or [],
    )
    _safe_persist_session_state(current, session_id, state)
    return {"session_id": session_id, "palette": state.get("palette")}


@app.post("/api/chat/palettes/clear")
def clear_color_palette(
    payload: schemas.PaletteClearRequest,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Drop the selected palette constraint (user asked to broaden colors)."""
    session_id = _resolve_session(current, payload.session_id)
    state = _safe_get_session_state(current, session_id)
    state = clear_palette(state)
    _safe_persist_session_state(current, session_id, state)
    return {"session_id": session_id, "palette": None}


# ── Chat recommendation endpoints ────────────────────────────────────────────

@app.post("/api/chat/recommend", response_model=schemas.RecommendResponse, status_code=status.HTTP_201_CREATED)
def get_outfit_recommendation(
    payload: schemas.RecommendRequest,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    AI Stylist: given an occasion, pick an outfit from the user's tagged
    wardrobe. Delegates the picking logic to ml_stubs.recommend_outfit, which
    calls the real Groq-backed ml/chatbot implementation (see that module's
    README). Persists the recommendation so it shows up in chat history.

    Conversation memory (§4): the per-session state (accumulated preferences,
    structured outfit history, selected palette, rolling message window) is
    loaded from the chat_sessions row, updated with this turn's message(s),
    and persisted back before returning.

    Regeneration (§3): when ``is_regenerate`` is true (UI button or intent
    classifier), the server-side duplicate guard compares the generated outfit
    against every previously suggested outfit in the session and regenerates
    once with an explicit avoid-items list if it's a duplicate.
    """
    # Resolve the chat session: reuse the caller's if provided, else create one.
    session_id = _resolve_session(current, payload.session_id)

    # Load per-session memory.
    state = _safe_get_session_state(current, session_id)

    # Accumulate the user's newly stated preferences into session memory.
    state = update_preferences(state, extract_preferences_from_text(payload.occasion))
    if payload.color_preference:
        state = update_preferences(state, {"colors": payload.color_preference})
    # Record the user's message in the rolling window BEFORE the LLM call.
    state = add_message(state, "user", payload.occasion)

    wardrobe_dicts = _load_wardrobe(current)
    style_preference = current.profile.get("style_preference")

    result = ml_stubs.recommend_outfit(
        payload.occasion,
        wardrobe_dicts,
        style_preference=style_preference,
        conversation_state=state,
        is_regenerate=payload.is_regenerate,
    )

    # Update session memory with the assistant's reply + the structured outfit.
    state = apply_message_update(state, payload.occasion, result["reasoning"])
    state = add_outfit(state, result["outfit"])
    _safe_persist_session_state(current, session_id, state)

    # Log the conversation to chat_messages and persist the recommendation.
    _log_messages(current, session_id, payload.occasion, result["reasoning"])
    rec_id = _persist_recommendation(current, session_id, result)

    return schemas.RecommendResponse(
        occasion=result["occasion"],
        outfit=schemas.OutfitPick(**result["outfit"]),
        reasoning=result["reasoning"],
        recommendation_id=rec_id,
        session_id=session_id,
    )


@app.post("/api/chat/recommend/stream")
def get_outfit_recommendation_stream(
    payload: schemas.RecommendStreamRequest,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Streaming AI Stylist endpoint. Behaves like POST /api/chat/recommend but
    returns the response as Server-Sent Events (SSE) so the frontend can
    display the bot's reply word-by-word, ChatGPT-style.

    The response is a stream of newline-delimited JSON objects, each with a
    "type" field:

      {"type": "reasoning", "content": "<partial text>"}
        — Accumulate these to display the reasoning as it streams.

      {"type": "outfit", "outfit": {"top": id|None, ...}}
        — The final outfit (emitted once, at the end).

      {"type": "done", "result": {<full recommendation>}}
        — The complete recommendation, same shape as the non-streaming
          endpoint's response (minus recommendation_id, which is assigned
          after the stream completes).

      {"type": "error", "error": "<message>"}
        — Emitted if the LLM call fails.

    The session is resolved the same way as the non-streaming endpoint:
    reuse the caller's session_id if provided, else create a new one.
    Per-session conversation memory (preferences, outfit history, palette,
    rolling message window) is loaded before generation and persisted after
    the stream completes, so follow-ups in the same session have full context.
    """
    # Resolve the chat session + load per-session memory synchronously.
    session_id = _resolve_session(current, payload.session_id)
    state = _safe_get_session_state(current, session_id)

    # Accumulate the user's newly stated preferences into session memory.
    state = update_preferences(state, extract_preferences_from_text(payload.occasion))
    if payload.color_preference:
        state = update_preferences(state, {"colors": payload.color_preference})
    # Record the user's message in the rolling window BEFORE the LLM call.
    state = add_message(state, "user", payload.occasion)

    wardrobe_dicts = _load_wardrobe(current)
    style_preference = current.profile.get("style_preference")
    is_regenerate = payload.is_regenerate

    def _stream():
        """Generator that yields SSE-formatted chunks.

        When the LLM finishes (the 'done' chunk arrives), we persist the
        session memory and the recommendation to the database — same as the
        non-streaming endpoint — so it shows up in chat history. The
        recommendation_id is added to the 'done' chunk's result before it's
        sent to the client.
        """
        try:
            current_state = state  # captured from the enclosing scope
            streamed_something = False
            for chunk in ml_stubs.recommend_outfit_stream(
                payload.occasion,
                wardrobe_dicts,
                style_preference=style_preference,
                conversation_state=current_state,
                is_regenerate=is_regenerate,
            ):
                streamed_something = True
                if chunk["type"] == "done":
                    result = chunk["result"]

                    # Update + persist session memory (assistant message +
                    # structured outfit in history).
                    current_state = apply_message_update(
                        current_state, payload.occasion, result["reasoning"]
                    )
                    current_state = add_outfit(current_state, result["outfit"])
                    _safe_persist_session_state(current, session_id, current_state)

                    # Persist the conversation: user message + assistant reasoning.
                    _log_messages(current, session_id, payload.occasion, result["reasoning"])
                    # Persist the recommendation + its items.
                    rec_id = _persist_recommendation(current, session_id, result)

                    # Attach the recommendation_id + session_id to the result --
                    # session_id lets the frontend learn a lazily-created
                    # session on the first turn and reuse it thereafter.
                    result["recommendation_id"] = rec_id
                    result["session_id"] = session_id
                    chunk["result"] = result

                yield f"data: {json.dumps(chunk)}\n\n"
            if not streamed_something:
                yield f"data: {json.dumps({'type': 'error', 'error': 'No response from stylist.'})}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'error': str(exc)})}\n\n"

    return StreamingResponse(_stream(), media_type="text/event-stream")


# ==========================================
# 5. VIRTUAL TRY-ON ENDPOINTS
# ==========================================

@app.get("/api/tryon", response_model=List[schemas.TryonRequestResponse])
def get_my_tryon_requests(current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user)):
    """Fetch virtual try-on history for the authenticated user."""
    res = current.db.table("tryon_requests").select("*").execute()
    return res.data


@app.get("/api/tryon/history", response_model=schemas.TryOnHistoryResponse)
def get_tryon_history(
    limit: int = 20,
    offset: int = 0,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Fetch the authenticated user's try-on history, most recent first.

    Paginated via limit/offset (limit defaults to 20, capped at 100). RLS
    scopes every query to the caller's own rows -- no explicit user_id filter
    needed. Each request embeds its individual garments (joined through
    tryon_request_items -> wardrobe_items) so the frontend can render each
    piece (shirt, trousers, ...) as a separate object with its own image and
    label, not one concatenated image.
    """
    limit = max(1, min(limit, 100))
    offset = max(0, offset)

    # Fetch the paginated page of try-on requests (flat, no nested embeds).
    res = (
        current.db.table("tryon_requests")
        .select("*")
        .order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )

    count_res = (
        current.db.table("tryon_requests")
        .select("id", count="exact")
        .execute()
    )

    # Batch-load garments for exactly this page's request ids. Doing this as
    # two flat, indexed queries (tryon_request_items -> wardrobe_items) instead
    # of a 3-level PostgREST nested embed avoids the N+1 / full-scan behaviour
    # that made the history endpoint slow as the tables grew.
    request_ids = [req["id"] for req in res.data]
    garments_by_request = {}
    if request_ids:
        tri_res = (
            current.db.table("tryon_request_items")
            .select("tryon_request_id, wardrobe_item_id, wardrobe_item:wardrobe_items(image_url, type)")
            .in_("tryon_request_id", request_ids)
            .execute()
        )
        for row in tri_res.data:
            wardrobe_item = row.get("wardrobe_item") or {}
            garments_by_request.setdefault(row["tryon_request_id"], []).append(
                schemas.TryOnHistoryItemGarment(
                    wardrobe_item_id=wardrobe_item.get("id") or row.get("wardrobe_item_id", ""),
                    image_url=wardrobe_item.get("image_url", ""),
                    label=wardrobe_item.get("type", ""),
                )
            )

    items = []
    for req in res.data:
        items.append(
            schemas.TryOnHistoryItem(
                id=req["id"],
                result_image_url=req.get("result_image_url"),
                status=req["status"],
                created_at=req["created_at"],
                completed_at=req.get("completed_at"),
                garments=garments_by_request.get(req["id"], []),
            )
        )

    return schemas.TryOnHistoryResponse(
        items=items,
        total=count_res.count,
        limit=limit,
        offset=offset,
    )


@app.get("/api/tryon/request/{request_id}", response_model=schemas.TryonRequestResponse)
def get_tryon_request(
    request_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Poll a single try-on request for status/result (useful once try-on runs async)."""
    res = current.db.table("tryon_requests").select("*").eq("id", request_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Try-on request not found")
    return res.data[0]


@app.delete("/api/tryon/request/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_tryon_request(
    request_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Delete a try-on request by its UUID. tryon_request_items references
    tryon_requests with ON DELETE CASCADE in the Supabase schema
    (backend/supabase/schema.sql), so the database cleans up the child
    garment rows automatically.

    REST DELETE is idempotent: deleting a row that's already gone (or that
    RLS hides from this user) is a no-op returning 204, not a 404. This
    keeps the frontend free of spurious "Try-on request not found" errors
    when a delete is retried or the row was already removed.
    """
    try:
        current.db.table("tryon_requests").delete().eq("id", request_id).execute()
    except Exception:
        # Row doesn't exist, is already deleted, or is hidden by RLS -> no-op.
        pass
    return None


@app.post("/api/tryon", status_code=status.HTTP_201_CREATED)
def create_tryon_request(
    tryon: schemas.TryonRequestCreate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Create a virtual try-on request.

    Default (async): publishes to the tryon.jobs queue and returns
    {job_id, status: "queued"} immediately -- backend/worker.py does the
    actual compositing (55-60s+ per garment against the live Modal
    deployment, see ml/tryon/README.md) and the client polls
    GET /api/jobs/{job_id} for the result. The tryon_requests /
    tryon_request_items rows are still created here, synchronously, exactly
    as before (cheap DB writes, not the slow part) so try-on history keeps
    working unchanged -- the worker updates that same row to
    completed/failed once it's done, using tryon_request_id carried in the
    job's DB payload (not in the RabbitMQ message itself: per the jobs
    table's own design, the DB is the source of truth and the message is
    just a "go look at job X" pointer, so the wire message stays exactly
    the minimal shape in job.schema.json while the DB payload can carry a
    couple of extra internal fields like this one).

    SYNC_TRYON=1 (fallback): the original fully-inline behavior, kept only
    until the worker path is proven, then this branch and the flag are
    deleted.
    """
    garment_urls = []
    garment_types = []
    if tryon.wardrobe_item_ids:
        items_res = (
            current.db.table("wardrobe_items").select("*").in_("id", tryon.wardrobe_item_ids).execute()
        )
        # .in_() does not preserve the input list's order -- rebuild it
        # explicitly, since garments are composited sequentially and order
        # matters (see ml/tryon/tryon.py).
        items_by_id = {i["id"]: i for i in items_res.data}
        ordered_items = [items_by_id[iid] for iid in tryon.wardrobe_item_ids if iid in items_by_id]
        garment_urls = [i["image_url"] for i in ordered_items]
        garment_types = [i["type"] for i in ordered_items]

    req_payload = {
        "user_id": current.profile["id"],
        "person_image_url": tryon.person_image_url,
        "status": "processing",
    }
    req_res = current.db.table("tryon_requests").insert(req_payload).execute()
    db_req = req_res.data[0]

    if tryon.wardrobe_item_ids:
        item_rows = [
            {"tryon_request_id": db_req["id"], "wardrobe_item_id": iid}
            for iid in tryon.wardrobe_item_ids
        ]
        current.db.table("tryon_request_items").insert(item_rows).execute()

    if SYNC_TRYON:
        try:
            result = ml_stubs.generate_tryon(tryon.person_image_url, garment_urls, garment_types=garment_types)
            result_url = _persist_tryon_result(current, result["result_image_url"])
            update_payload = {
                "status": "completed",
                "result_image_url": result_url,
                "completed_at": datetime.utcnow().isoformat(),
            }
        except Exception as e:
            update_payload = {"status": "failed", "error_message": str(e)}

        update_res = current.db.table("tryon_requests").update(update_payload).eq("id", db_req["id"]).execute()
        return update_res.data[0]

    # -- Async path (default) --
    job_id = str(uuid.uuid4())
    # Wire message: exactly job.schema.json's tryon_job_message shape.
    wire_message = {
        "job_id": job_id,
        "user_id": current.profile["id"],
        "person_image_url": tryon.person_image_url,
        "garment_image_urls": garment_urls,
    }
    # DB payload: the same fields plus internal-only extras the worker needs
    # (garment_types improves per-garment targeting but ml_stubs.generate_tryon
    # already treats it as optional; tryon_request_id is how the worker finds
    # the row to update). The DB row is the source of truth, not the message.
    db_payload = {**wire_message, "garment_types": garment_types, "tryon_request_id": db_req["id"]}

    current.db.table("jobs").insert({
        "job_id": job_id,
        "user_id": current.profile["id"],
        "type": "tryon",
        "status": "queued",
        "payload": db_payload,
    }).execute()

    queue_publisher.publish_job("tryon.jobs", wire_message)

    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}", response_model=schemas.JobResponse)
def get_job(
    job_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Poll a job's status/result/error. RLS scopes this to the caller's
    own jobs (see 'own jobs - select' policy in schema.sql)."""
    res = current.db.table("jobs").select("*").eq("job_id", job_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Job not found")
    return res.data[0]