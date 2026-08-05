import base64
import mimetypes
import os
import uuid
from datetime import datetime
from typing import List

from fastapi import FastAPI, Depends, HTTPException, status, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware

from app import schemas
from app import auth as auth_utils
from app import ml_stubs

app = FastAPI(
    title="WardrobeMax API",
    description="Backend service for WardrobeMax smart wardrobe & AI stylist.",
    version="1.0.0"
)

# Enable CORS for frontend integration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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
    tryon_requests.result_image_url balloons every history page load (each
    encoded PNG is ~1MB of text), so upload it to Storage like every other
    image in the app and keep just the URL."""
    if not result_image_url.startswith("data:"):
        return result_image_url
    header, _, encoded = result_image_url.partition(",")
    content_type = header.removeprefix("data:").split(";")[0] or "image/png"
    file_bytes = base64.b64decode(encoded)
    return _upload_to_storage(current, file_bytes, "result.png", content_type)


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
    Upload a clothing photo. The background is stripped first (ml_stubs.
    remove_background) so the item is stored and displayed as an isolated
    product-style cutout instead of the raw phone photo — this is also what
    later gets fed to ml/tryon as the garment image, and CatVTON expects
    flat/ghost-mannequin-style garment shots, not busy backgrounds. The
    cutout is then auto-tagged (type, color, formality, season) via
    ml_stubs.tag_image — see that module for how to swap in the real
    Gemini/Ollama vision pipeline.
    """
    image_bytes = image.file.read()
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
    }
    res = current.db.table("wardrobe_items").insert(payload).execute()
    return res.data[0]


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


@app.get("/api/chat/sessions", response_model=schemas.ChatSessionListResponse)
def list_chat_sessions(
    limit: int = 20,
    offset: int = 0,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    List the authenticated user's chat history, most recent session first.
    Each entry is a summary (id, dates, a preview from the first user
    message, message count) -- fetch a session's full messages via
    GET /api/chat/session/{id} once the user actually opens it.
    """
    limit = max(1, min(limit, 100))
    offset = max(0, offset)

    res = (
        current.db.table("chat_sessions")
        .select("*, chat_messages(sender, message, created_at)")
        .order("started_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    count_res = current.db.table("chat_sessions").select("id", count="exact").execute()

    items = []
    for session in res.data:
        msgs = sorted(session.get("chat_messages") or [], key=lambda m: m["created_at"])
        preview = next((m["message"] for m in msgs if m["sender"] == "user"), None)
        items.append(
            schemas.ChatSessionListItem(
                id=session["id"],
                started_at=session["started_at"],
                ended_at=session.get("ended_at"),
                preview=preview,
                message_count=len(msgs),
            )
        )

    return schemas.ChatSessionListResponse(items=items, total=count_res.count, limit=limit, offset=offset)


@app.get("/api/chat/session/{session_id}", response_model=schemas.ChatSessionResponse)
def get_chat_session(
    session_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Fetch one chat session with its full message list, oldest first."""
    res = (
        current.db.table("chat_sessions")
        .select("*, messages:chat_messages(*)")
        .eq("id", session_id)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Chat session not found")
    session = res.data[0]
    session["messages"] = sorted(session.get("messages") or [], key=lambda m: m["created_at"])
    return session


@app.delete("/api/chat/session/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_chat_session(
    session_id: str,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """Delete a chat session (cascades to its messages -- RLS scopes this to the caller's own sessions)."""
    res = current.db.table("chat_sessions").delete().eq("id", session_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Chat session not found")
    return None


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
    """
    items_res = current.db.table("wardrobe_items").select("*").execute()
    wardrobe_dicts = [
        {"id": i["id"], "type": i["type"], "color": i["color"], "formality": i["formality"], "season": i["season"]}
        for i in items_res.data
    ]

    style_preference = current.profile.get("style_preference")
    result = ml_stubs.recommend_outfit(payload.occasion, wardrobe_dicts, style_preference=style_preference)

    rec_payload = {
        "session_id": payload.session_id,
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

    return schemas.RecommendResponse(
        occasion=result["occasion"],
        outfit=schemas.OutfitPick(**result["outfit"]),
        reasoning=result["reasoning"],
        recommendation_id=rec["id"],
    )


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

    res = (
        current.db.table("tryon_requests")
        .select("*, garments:tryon_request_items(wardrobe_item_id, wardrobe_item:wardrobe_items(image_url, type))")
        .order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )

    count_res = (
        current.db.table("tryon_requests")
        .select("id", count="exact")
        .execute()
    )

    items = []
    for req in res.data:
        garments = []
        for row in req.get("garments") or []:
            wardrobe_item = row.get("wardrobe_item") or {}
            garments.append(
                schemas.TryOnHistoryItemGarment(
                    wardrobe_item_id=wardrobe_item.get("id") or row.get("wardrobe_item_id", ""),
                    image_url=wardrobe_item.get("image_url", ""),
                    label=wardrobe_item.get("type", ""),
                )
            )
        items.append(
            schemas.TryOnHistoryItem(
                id=req["id"],
                result_image_url=req.get("result_image_url"),
                status=req["status"],
                created_at=req["created_at"],
                completed_at=req.get("completed_at"),
                garments=garments,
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


@app.post("/api/tryon", response_model=schemas.TryonRequestResponse, status_code=status.HTTP_201_CREATED)
def create_tryon_request(
    tryon: schemas.TryonRequestCreate,
    current: auth_utils.CurrentUser = Depends(auth_utils.get_current_user),
):
    """
    Create a virtual try-on request and generate the result. Delegates the
    compositing to ml_stubs.generate_tryon — see that module for how to swap
    in the real CatVTON-over-ngrok pipeline (at which point this should move
    to a background task and return status="processing" immediately).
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
