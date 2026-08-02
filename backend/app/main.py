import os
import uuid
from datetime import datetime
from typing import List, Optional

from fastapi import FastAPI, Depends, HTTPException, status, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app.database import engine, get_db, Base
from app import models, schemas
from app import auth as auth_utils
from app import ml_stubs

# Bind tables metadata
Base.metadata.create_all(bind=engine)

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

# Uploaded clothing/person photos are served back as static files.
UPLOAD_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "static", "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)
app.mount("/static", StaticFiles(directory=os.path.join(os.path.dirname(os.path.dirname(__file__)), "static")), name="static")


def _save_upload(file: UploadFile) -> str:
    """Persist an uploaded file to disk and return its public URL path."""
    ext = os.path.splitext(file.filename or "")[1] or ".jpg"
    filename = f"{uuid.uuid4().hex}{ext}"
    dest_path = os.path.join(UPLOAD_DIR, filename)
    with open(dest_path, "wb") as f:
        f.write(file.file.read())
    return f"/static/uploads/{filename}"


@app.get("/")
def read_root():
    return {"message": "Welcome to WardrobeMax API"}


@app.get("/api/db-check")
def check_db(db: Session = Depends(get_db)):
    """Check database connectivity and count records across core tables."""
    try:
        user_count = db.query(models.User).count()
        item_count = db.query(models.WardrobeItem).count()
        outfit_count = db.query(models.Outfit).count()
        return {
            "status": "success",
            "message": "Successfully connected to MySQL database (wardrobe_max)!",
            "users_count": user_count,
            "items_count": item_count,
            "outfits_count": outfit_count
        }
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Database connection failed: {str(e)}"
        )


# ==========================================
# 1. USER ENDPOINTS
# ==========================================

@app.get("/api/users/me", response_model=schemas.UserResponse)
def get_current_user_profile(current_user: models.User = Depends(auth_utils.get_current_user)):
    """Fetch the profile of the currently authenticated user.
    NOTE: must stay declared before /api/users/{user_id} — otherwise FastAPI
    matches "me" as a user_id on the parameterized route below."""
    return current_user


@app.patch("/api/users/me", response_model=schemas.UserResponse)
def update_current_user_profile(
    payload: schemas.UserUpdate,
    current_user: models.User = Depends(auth_utils.get_current_user),
    db: Session = Depends(get_db),
):
    """Edit the authenticated user's own profile (e.g. style_preference for
    the AI Stylist). Only fields present in the request body change."""
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(current_user, field, value)
    db.commit()
    db.refresh(current_user)
    return current_user


@app.get("/api/users/{user_id}", response_model=schemas.UserResponse)
def get_user_profile(user_id: str, db: Session = Depends(get_db)):
    """Fetch user profile details."""
    user = db.query(models.User).filter(models.User.user_id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@app.post("/api/users", response_model=schemas.UserResponse, status_code=status.HTTP_201_CREATED)
def create_user(user: schemas.UserCreate, db: Session = Depends(get_db)):
    """Register a new user."""
    existing_user = db.query(models.User).filter(models.User.user_id == user.user_id).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="User ID already registered")
    
    db_user = models.User(**user.model_dump())
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user


# ==========================================
# 1b. AUTH ENDPOINTS
# ==========================================

@app.post("/api/auth/signup", response_model=schemas.TokenResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: schemas.SignupRequest, db: Session = Depends(get_db)):
    """Register a new user with a hashed password and return a bearer token."""
    existing = db.query(models.User).filter(models.User.email == payload.email).first()
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email already exists")

    user_id = f"user-{uuid.uuid4().hex[:12]}"
    db_user = models.User(
        user_id=user_id,
        username=payload.username,
        email=payload.email,
        password_hash=auth_utils.hash_password(payload.password),
        style_preference=payload.style_preference,
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)

    token = auth_utils.create_access_token(user_id)
    return schemas.TokenResponse(access_token=token, user=db_user)


@app.post("/api/auth/login", response_model=schemas.TokenResponse)
def login(payload: schemas.LoginRequest, db: Session = Depends(get_db)):
    """Verify credentials and return a bearer token."""
    user = db.query(models.User).filter(models.User.email == payload.email).first()
    if not user or not user.password_hash or not auth_utils.verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")

    token = auth_utils.create_access_token(user.user_id)
    return schemas.TokenResponse(access_token=token, user=user)


@app.post("/api/upload")
def upload_generic_image(image: UploadFile = File(...)):
    """
    Generic image upload — used for the try-on person photo (which has no
    tagging/DB record of its own, unlike wardrobe item uploads).
    Returns { "url": "/static/uploads/..." }.
    """
    url = _save_upload(image)
    return {"url": url}


# ==========================================
# 2. WARDROBE ENDPOINTS
# ==========================================

@app.get("/api/wardrobe/{user_id}", response_model=List[schemas.WardrobeItemResponse])
def get_user_wardrobe(user_id: str, db: Session = Depends(get_db)):
    """Fetch all wardrobe items belonging to a specific user (e.g., 'test_user_1')."""
    items = db.query(models.WardrobeItem).filter(models.WardrobeItem.user_id == user_id).all()
    return items


@app.post("/api/wardrobe", response_model=schemas.WardrobeItemResponse, status_code=status.HTTP_201_CREATED)
def create_wardrobe_item(item: schemas.WardrobeItemCreate, db: Session = Depends(get_db)):
    """Add a new clothing item to the wardrobe."""
    item_data = item.model_dump()
    
    if not item_data.get("id"):
        item_data["id"] = f"wi-{uuid.uuid4().hex[:8]}"
        
    db_item = models.WardrobeItem(**item_data)
    
    try:
        db.add(db_item)
        db.commit()
        db.refresh(db_item)
        return db_item
    except Exception as e:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to create wardrobe item: {str(e)}"
        )


@app.post("/api/wardrobe/upload", response_model=schemas.WardrobeItemResponse, status_code=status.HTTP_201_CREATED)
def upload_wardrobe_item(
    image: UploadFile = File(...),
    user_id: str = Form("test_user_1"),
    db: Session = Depends(get_db),
):
    """
    Upload a clothing photo. The image is saved and auto-tagged (type, color,
    formality, season) via ml_stubs.tag_image — see that module for how to
    swap in the real Gemini/Ollama vision pipeline.
    """
    image_bytes = image.file.read()
    image.file.seek(0)
    image_url = _save_upload(image)
    tags = ml_stubs.tag_image(image_bytes)

    db_item = models.WardrobeItem(
        id=f"wi-{uuid.uuid4().hex[:8]}",
        user_id=user_id,
        image_url=image_url,
        type=tags["type"],
        color=tags["color"],
        formality=tags["formality"],
        season=tags["season"],
    )
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item


@app.patch("/api/wardrobe/{item_id}", response_model=schemas.WardrobeItemResponse)
def update_wardrobe_item(item_id: str, updates: schemas.WardrobeItemUpdate, db: Session = Depends(get_db)):
    """Edit fields on an existing wardrobe item (partial update)."""
    db_item = db.query(models.WardrobeItem).filter(models.WardrobeItem.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Wardrobe item not found")

    for field, value in updates.model_dump(exclude_unset=True).items():
        setattr(db_item, field, value)

    db.commit()
    db.refresh(db_item)
    return db_item


@app.delete("/api/wardrobe/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_wardrobe_item(item_id: str, db: Session = Depends(get_db)):
    """
    Delete a wardrobe item by its unique ID string.

    outfit_items / recommendation_items / tryon_request_items reference
    wardrobe items with an ON DELETE NO ACTION foreign key (required so the
    schema is valid on SQL Server — see the comment on OutfitItem in
    models.py), so we clean those up explicitly first rather than relying on
    DB-level cascade.
    """
    db_item = db.query(models.WardrobeItem).filter(models.WardrobeItem.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Wardrobe item not found")

    db.query(models.OutfitItem).filter(models.OutfitItem.wardrobe_item_id == item_id).delete()
    db.query(models.RecommendationItem).filter(models.RecommendationItem.wardrobe_item_id == item_id).delete()
    db.query(models.TryonRequestItem).filter(models.TryonRequestItem.wardrobe_item_id == item_id).delete()

    db.delete(db_item)
    db.commit()
    return None


# ==========================================
# 3. OUTFIT ENDPOINTS
# ==========================================

@app.get("/api/outfits/{user_id}", response_model=List[schemas.OutfitResponse])
def get_user_outfits(user_id: str, db: Session = Depends(get_db)):
    """Fetch all saved outfits for a specific user."""
    outfits = db.query(models.Outfit).filter(models.Outfit.user_id == user_id).all()
    return outfits


@app.post("/api/outfits", response_model=schemas.OutfitResponse, status_code=status.HTTP_201_CREATED)
def create_outfit(outfit: schemas.OutfitCreate, db: Session = Depends(get_db)):
    """Create a new outfit with linked wardrobe items."""
    outfit_id = outfit.id or f"outfit-{uuid.uuid4().hex[:8]}"
    
    db_outfit = models.Outfit(
        id=outfit_id,
        user_id=outfit.user_id,
        name=outfit.name,
        occasion=outfit.occasion
    )
    db.add(db_outfit)
    
    for item in outfit.items:
        db_item = models.OutfitItem(
            outfit_id=outfit_id,
            wardrobe_item_id=item.wardrobe_item_id,
            role=item.role
        )
        db.add(db_item)
        
    db.commit()
    db.refresh(db_outfit)
    return db_outfit


# ==========================================
# 4. AI CHAT & STYLIST ENDPOINTS
# ==========================================

@app.post("/api/chat/session", response_model=schemas.ChatSessionResponse, status_code=status.HTTP_201_CREATED)
def start_chat_session(session_data: schemas.ChatSessionCreate, db: Session = Depends(get_db)):
    """Start a new AI Stylist chat session."""
    session_id = f"cs-{uuid.uuid4().hex[:8]}"
    db_session = models.ChatSession(
        id=session_id,
        user_id=session_data.user_id
    )
    db.add(db_session)
    db.commit()
    db.refresh(db_session)
    return db_session


@app.post("/api/chat/message", response_model=schemas.ChatMessageResponse, status_code=status.HTTP_201_CREATED)
def post_chat_message(session_id: str, message: schemas.ChatMessageCreate, db: Session = Depends(get_db)):
    """Send a chat message within an existing session."""
    session = db.query(models.ChatSession).filter(models.ChatSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Chat session not found")
        
    db_msg = models.ChatMessage(
        session_id=session_id,
        sender=message.sender,
        message=message.message
    )
    db.add(db_msg)
    db.commit()
    db.refresh(db_msg)
    return db_msg


@app.post("/api/chat/recommend", response_model=schemas.RecommendResponse, status_code=status.HTTP_201_CREATED)
def get_outfit_recommendation(payload: schemas.RecommendRequest, db: Session = Depends(get_db)):
    """
    AI Stylist: given an occasion, pick an outfit from the user's tagged
    wardrobe. Delegates the picking logic to ml_stubs.recommend_outfit — see
    that module for how to swap in the real Gemini tool-calling pipeline.
    Persists the recommendation so it shows up in chat history.
    """
    items = db.query(models.WardrobeItem).filter(models.WardrobeItem.user_id == payload.user_id).all()
    wardrobe_dicts = [
        {"id": i.id, "type": i.type, "color": i.color, "formality": i.formality, "season": i.season}
        for i in items
    ]

    user = db.query(models.User).filter(models.User.user_id == payload.user_id).first()
    style_preference = user.style_preference if user else None

    result = ml_stubs.recommend_outfit(payload.occasion, wardrobe_dicts, style_preference=style_preference)

    rec_id = f"rec-{uuid.uuid4().hex[:8]}"
    db_rec = models.StylistRecommendation(
        id=rec_id,
        session_id=payload.session_id,
        user_id=payload.user_id,
        reasoning=result["reasoning"],
    )
    db.add(db_rec)
    db.flush()  # parent row must exist before children referencing it via FK
    for wardrobe_item_id in [v for v in result["outfit"].values() if v]:
        db.add(models.RecommendationItem(recommendation_id=rec_id, wardrobe_item_id=wardrobe_item_id))
    db.commit()

    return schemas.RecommendResponse(
        occasion=result["occasion"],
        outfit=schemas.OutfitPick(**result["outfit"]),
        reasoning=result["reasoning"],
        recommendation_id=rec_id,
    )


# ==========================================
# 5. VIRTUAL TRY-ON ENDPOINTS
# ==========================================

@app.get("/api/tryon/{user_id}", response_model=List[schemas.TryonRequestResponse])
def get_user_tryon_requests(user_id: str, db: Session = Depends(get_db)):
    """Fetch virtual try-on history for a user."""
    requests = db.query(models.TryonRequest).filter(models.TryonRequest.user_id == user_id).all()
    return requests


@app.get("/api/tryon/request/{request_id}", response_model=schemas.TryonRequestResponse)
def get_tryon_request(request_id: str, db: Session = Depends(get_db)):
    """Poll a single try-on request for status/result (useful once try-on runs async)."""
    db_req = db.query(models.TryonRequest).filter(models.TryonRequest.id == request_id).first()
    if not db_req:
        raise HTTPException(status_code=404, detail="Try-on request not found")
    return db_req


@app.post("/api/tryon", response_model=schemas.TryonRequestResponse, status_code=status.HTTP_201_CREATED)
def create_tryon_request(tryon: schemas.TryonRequestCreate, db: Session = Depends(get_db)):
    """
    Create a virtual try-on request and generate the result. Delegates the
    compositing to ml_stubs.generate_tryon — see that module for how to swap
    in the real CatVTON-over-ngrok pipeline (at which point this should move
    to a background task and return status="processing" immediately).
    """
    req_id = f"tr-{uuid.uuid4().hex[:8]}"

    garment_urls = []
    garment_types = []
    if tryon.wardrobe_item_ids:
        items = db.query(models.WardrobeItem).filter(models.WardrobeItem.id.in_(tryon.wardrobe_item_ids)).all()
        # `id.in_(...)` does not preserve the input list's order -- rebuild
        # it explicitly, since garments are composited sequentially and
        # order matters (see ml/tryon/tryon.py).
        items_by_id = {i.id: i for i in items}
        ordered_items = [items_by_id[iid] for iid in tryon.wardrobe_item_ids if iid in items_by_id]
        garment_urls = [i.image_url for i in ordered_items]
        garment_types = [i.type for i in ordered_items]

    db_req = models.TryonRequest(
        id=req_id,
        user_id=tryon.user_id,
        person_image_url=tryon.person_image_url,
        status="processing",
    )
    db.add(db_req)
    db.flush()  # parent row must exist before children referencing it via FK
    for item_id in tryon.wardrobe_item_ids:
        db.add(models.TryonRequestItem(tryon_request_id=req_id, wardrobe_item_id=item_id))
    db.commit()

    try:
        result = ml_stubs.generate_tryon(tryon.person_image_url, garment_urls, garment_types=garment_types)
        db_req.status = "completed"
        db_req.result_image_url = result["result_image_url"]
        db_req.completed_at = datetime.utcnow()
    except Exception as e:
        db_req.status = "failed"
        db_req.error_message = str(e)

    db.commit()
    db.refresh(db_req)
    return db_req