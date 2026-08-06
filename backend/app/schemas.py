from pydantic import BaseModel, ConfigDict
from typing import Optional, List, Literal
from datetime import datetime

StylePreference = Literal["feminine", "masculine", "no_preference"]


class UserResponse(BaseModel):
    id: str
    username: Optional[str] = None
    email: Optional[str] = None
    style_preference: StylePreference = "no_preference"
    model_image_url: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UserUpdate(BaseModel):
    """PATCH semantics -- only provided fields change."""
    username: Optional[str] = None
    style_preference: Optional[StylePreference] = None
    model_image_url: Optional[str] = None


class WardrobeItemBase(BaseModel):
    image_url: str
    type: str
    color: str
    formality: str  # Options: 'casual', 'semi-formal', 'formal'
    season: str     # Options: 'summer', 'winter', 'all-season'


class WardrobeItemCreate(WardrobeItemBase):
    pass  # id + user_id are server-assigned


class WardrobeItemUpdate(BaseModel):
    """All fields optional — PATCH semantics, only provided fields change."""
    image_url: Optional[str] = None
    type: Optional[str] = None
    color: Optional[str] = None
    formality: Optional[str] = None
    season: Optional[str] = None


class WardrobeItemResponse(BaseModel):
    """Deliberately NOT a WardrobeItemBase subclass: tag fields are required
    there (POST /api/wardrobe creates a row with already-known tags) but
    optional here, since an item can now be returned mid-processing
    (status='processing', worker hasn't tagged it yet -- see
    docs/jobs-table-migration.sql) by any of the routes that use this model
    (GET /api/wardrobe, POST /api/wardrobe, POST /api/wardrobe/upload,
    PATCH /api/wardrobe/{id})."""
    id: str
    user_id: str
    image_url: str
    type: Optional[str] = None
    color: Optional[str] = None
    formality: Optional[str] = None  # Options: 'casual', 'semi-formal', 'formal'
    season: Optional[str] = None     # Options: 'summer', 'winter', 'all-season'
    status: str = "ready"  # 'processing' | 'ready' | 'failed'
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OutfitItemCreate(BaseModel):
    wardrobe_item_id: str
    role: str  # Options: 'top', 'bottom', 'outerwear', 'shoes', 'accessory'


class OutfitItemResponse(OutfitItemCreate):
    id: int
    outfit_id: str

    model_config = ConfigDict(from_attributes=True)


class OutfitCreate(BaseModel):
    name: str
    occasion: Optional[str] = None
    items: List[OutfitItemCreate] = []


class OutfitResponse(BaseModel):
    id: str
    user_id: str
    name: str
    occasion: Optional[str] = None
    created_at: datetime
    items: List[OutfitItemResponse] = []

    model_config = ConfigDict(from_attributes=True)


class ChatMessageCreate(BaseModel):
    sender: str  # Options: 'user', 'assistant'
    message: str


class ChatMessageResponse(ChatMessageCreate):
    id: int
    session_id: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ChatSessionResponse(BaseModel):
    id: str
    user_id: str
    started_at: datetime
    ended_at: Optional[datetime] = None
    messages: List[ChatMessageResponse] = []

    model_config = ConfigDict(from_attributes=True)


class ChatMessageOutfitItem(BaseModel):
    """A single garment in a recommendation's outfit (for chat history view)."""
    wardrobe_item_id: str
    image_url: str
    label: str  # the wardrobe item's `type`, e.g. "shirt", "trousers"


class ChatMessageItem(BaseModel):
    """A single chat message in a session's thread (history view).

    For assistant messages that have a corresponding stylist_recommendation,
    `outfit` contains the recommended garment items (image + label) so the
    history view can render the outfit thumbnails alongside the reasoning.
    """
    id: int
    sender: str  # Options: 'user', 'assistant'
    message: str
    created_at: datetime
    outfit: Optional[List[ChatMessageOutfitItem]] = None


class ChatSessionSummary(BaseModel):
    """One chat session in the history list, with a preview.

    `preview` is the last message's text (or the first if the session has a
    single message) so the frontend can render a short conversation snippet
    without fetching the full thread.
    """
    id: str
    started_at: datetime
    ended_at: Optional[datetime] = None
    message_count: int
    preview: str


class ChatSessionsResponse(BaseModel):
    """Paginated list of chat sessions, most recent first."""
    items: List[ChatSessionSummary]
    total: int
    limit: int
    offset: int


class TryonRequestCreate(BaseModel):
    person_image_url: str
    wardrobe_item_ids: List[str] = []


class TryonRequestResponse(BaseModel):
    id: str
    user_id: str
    person_image_url: str
    status: str  # Options: 'pending', 'processing', 'completed', 'failed'
    result_image_url: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# ── Event-driven jobs (RabbitMQ) ──────────────────────────────────────────
# See /shared/contracts/job.schema.json for the full contract this mirrors.

class JobQueuedResponse(BaseModel):
    """Immediate response from POST /api/tryon (and, once converted,
    POST /api/wardrobe/upload) when SYNC_TRYON is not set -- the actual
    work happens in the worker, the client polls GET /api/jobs/{job_id}."""
    job_id: str
    status: str  # always 'queued' at creation time


class JobResponse(BaseModel):
    job_id: str
    user_id: str
    type: str  # 'tryon' | 'item_process'
    status: str  # 'queued' | 'processing' | 'ready' | 'failed'
    payload: dict
    result: Optional[dict] = None
    error: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TryOnHistoryItemGarment(BaseModel):
    """A single garment used in a try-on request.

    One object per `tryon_request_items` row, joined to its wardrobe item so
    the frontend can render each piece (shirt, trousers, ...) separately with
    its own image and label.
    """
    wardrobe_item_id: str
    image_url: str
    label: str  # the wardrobe item's `type`, e.g. "shirt", "trousers"


class TryOnHistoryItem(BaseModel):
    """One try-on request in the history list, including its garments."""
    id: str
    result_image_url: Optional[str] = None
    status: str  # Options: 'pending', 'processing', 'completed', 'failed'
    created_at: datetime
    completed_at: Optional[datetime] = None
    garments: List[TryOnHistoryItemGarment] = []


class TryOnHistoryResponse(BaseModel):
    """Paginated list of try-on requests, most recent first."""
    items: List[TryOnHistoryItem]
    total: int
    limit: int
    offset: int


# ── AI Stylist recommendation (matches shared/contracts/chatbot_response.schema.json) ─

class OutfitPick(BaseModel):
    top: Optional[str] = None
    bottom: Optional[str] = None
    shoes: Optional[str] = None
    accessory: Optional[str] = None


class TodaysPickResponse(BaseModel):
    """Hub's 4th doorway: one AI outfit pick per calendar day, cached on
    the user's own `users` row (today_pick / today_pick_date). Not a
    RecommendResponse -- there's no real session_id/recommendation_id
    here, this isn't a chat turn."""
    occasion: str
    outfit: OutfitPick
    reasoning: str
    generated_date: str  # YYYY-MM-DD, the server date this pick was made
    empty_wardrobe: bool = False


class RecommendRequest(BaseModel):
    occasion: str
    session_id: Optional[str] = None  # attach to an existing chat session if provided
    # Optional conversation context for the LLM (user + assistant turns).
    # When provided, the LLM uses this to maintain continuity and avoid
    # repeating previously suggested outfits.
    conversation_history: Optional[List[dict]] = None
    # Outfit dicts from prior turns in this conversation, used to steer the
    # LLM away from duplicate recommendations when the user asks for
    # alternatives.
    previously_recommended_outfits: Optional[List[dict]] = None
    # True when the caller detected a "give me a different outfit" intent
    # (UI regenerate button or intent classifier). Triggers the server-side
    # duplicate guard (see ml/chatbot/chatbot.py).
    is_regenerate: bool = False
    # Explicit color preference stated in the message ("in blue") — maps onto
    # the accumulated preferences and skips the palette-selection step.
    color_preference: Optional[str] = None


class RecommendResponse(BaseModel):
    occasion: str
    outfit: OutfitPick
    reasoning: str
    recommendation_id: str
    # Echoed back so the frontend can learn a lazily-created session id on
    # the very first turn of a conversation and reuse it for every turn
    # after (chat sessions are created on demand, not eagerly on mount).
    session_id: str


class ChatMessageHistoryItem(BaseModel):
    """A single message in the conversation history passed to the LLM."""
    role: str  # 'user' or 'assistant'
    content: str


class RecommendStreamRequest(BaseModel):
    """Request body for the streaming recommendation endpoint.

    Mirrors RecommendRequest but is a separate model so the streaming
    endpoint can evolve independently if needed.
    """
    occasion: str
    session_id: Optional[str] = None
    conversation_history: Optional[List[dict]] = None
    previously_recommended_outfits: Optional[List[dict]] = None
    # True when the caller detected a "give me a different outfit" intent
    # (UI regenerate button or intent classifier). Triggers the server-side
    # duplicate guard (see ml/chatbot/chatbot.py).
    is_regenerate: bool = False
    # Explicit color preference stated in the message ("in blue") — maps onto
    # the accumulated preferences and skips the palette-selection step.
    color_preference: Optional[str] = None


# ── Color palette (§5) ────────────────────────────────────────────────────────

class PaletteRequest(BaseModel):
    """Fetch achievable color palettes from the user's wardrobe."""
    session_id: Optional[str] = None  # optional; a session isn't required to preview palettes


class PaletteSelectRequest(BaseModel):
    """Persist the user's chosen palette on the conversation state."""
    session_id: Optional[str] = None
    palette_id: str


class PaletteClearRequest(BaseModel):
    """Drop the selected palette constraint."""
    session_id: Optional[str] = None
