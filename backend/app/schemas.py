from pydantic import BaseModel, ConfigDict, Field
from typing import Optional, List, Literal
from datetime import datetime

StylePreference = Literal["feminine", "masculine", "no_preference"]

class UserBase(BaseModel):
    username: Optional[str] = None
    email: Optional[str] = None
    style_preference: StylePreference = "no_preference"

class UserCreate(UserBase):
    user_id: str

class UserResponse(UserBase):
    user_id: str
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class UserUpdate(BaseModel):
    """PATCH semantics -- only provided fields change."""
    username: Optional[str] = None
    style_preference: Optional[StylePreference] = None


# ── Auth ─────────────────────────────────────────────────────────────────────

class SignupRequest(BaseModel):
    username: str
    email: str
    password: str = Field(min_length=8)
    style_preference: StylePreference = "no_preference"

class LoginRequest(BaseModel):
    email: str
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class WardrobeItemBase(BaseModel):
    user_id: str = "test_user_1"
    image_url: str
    type: str
    color: str
    formality: str  # Options: 'casual', 'semi-formal', 'formal'
    season: str     # Options: 'summer', 'winter', 'all-season'

class WardrobeItemCreate(WardrobeItemBase):
    id: Optional[str] = None  # Auto-generated UUID if omitted

class WardrobeItemUpdate(BaseModel):
    """All fields optional — PATCH semantics, only provided fields change."""
    image_url: Optional[str] = None
    type: Optional[str] = None
    color: Optional[str] = None
    formality: Optional[str] = None
    season: Optional[str] = None

class WardrobeItemResponse(WardrobeItemBase):
    id: str
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OutfitItemBase(BaseModel):
    wardrobe_item_id: str
    role: str  # Options: 'top', 'bottom', 'outerwear', 'shoes', 'accessory'

class OutfitItemCreate(OutfitItemBase):
    pass

class OutfitItemResponse(OutfitItemBase):
    id: int
    outfit_id: str

    model_config = ConfigDict(from_attributes=True)

class OutfitBase(BaseModel):
    user_id: str = "test_user_1"
    name: str
    occasion: Optional[str] = None

class OutfitCreate(OutfitBase):
    id: Optional[str] = None
    items: List[OutfitItemCreate] = []

class OutfitResponse(OutfitBase):
    id: str
    created_at: datetime
    items: List[OutfitItemResponse] = []

    model_config = ConfigDict(from_attributes=True)


class ChatMessageBase(BaseModel):
    sender: str  # Options: 'user', 'assistant'
    message: str

class ChatMessageCreate(ChatMessageBase):
    pass

class ChatMessageResponse(ChatMessageBase):
    id: int
    session_id: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

class ChatSessionCreate(BaseModel):
    user_id: str = "test_user_1"

class ChatSessionResponse(BaseModel):
    id: str
    user_id: str
    started_at: datetime
    ended_at: Optional[datetime] = None
    messages: List[ChatMessageResponse] = []

    model_config = ConfigDict(from_attributes=True)


class RecommendationItemCreate(BaseModel):
    wardrobe_item_id: str

class RecommendationItemResponse(BaseModel):
    id: int
    recommendation_id: str
    wardrobe_item_id: str

    model_config = ConfigDict(from_attributes=True)

class StylistRecommendationCreate(BaseModel):
    user_id: str = "test_user_1"
    session_id: Optional[str] = None
    reasoning: str
    item_ids: List[str] = []

class StylistRecommendationResponse(BaseModel):
    id: str
    user_id: str
    session_id: Optional[str] = None
    reasoning: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TryonRequestBase(BaseModel):
    user_id: str = "test_user_1"
    person_image_url: str

class TryonRequestCreate(TryonRequestBase):
    wardrobe_item_ids: List[str] = []

class TryonRequestResponse(TryonRequestBase):
    id: str
    status: str  # Options: 'pending', 'processing', 'completed', 'failed'
    result_image_url: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# ── AI Stylist recommendation (matches shared/contracts/chatbot_response.schema.json) ─

class OutfitPick(BaseModel):
    top: Optional[str] = None
    bottom: Optional[str] = None
    shoes: Optional[str] = None
    accessory: Optional[str] = None

class RecommendRequest(BaseModel):
    user_id: str = "test_user_1"
    occasion: str
    session_id: Optional[str] = None  # attach to an existing chat session if provided

class RecommendResponse(BaseModel):
    occasion: str
    outfit: OutfitPick
    reasoning: str
    recommendation_id: str