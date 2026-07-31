from typing import List, Optional
from pydantic import BaseModel


class WardrobeItem(BaseModel):
    id: str
    image_url: str
    type: str
    color: str
    formality: str
    season: str


class OccasionRequest(BaseModel):
    occasion: str


class Outfit(BaseModel):
    top: Optional[str] = None
    bottom: Optional[str] = None
    shoes: Optional[str] = None
    accessory: Optional[str] = None


class ChatbotResponse(BaseModel):
    occasion: str
    outfit: Outfit
    reasoning: str


class TryOnRequest(BaseModel):
    person_image_url: str
    garment_image_urls: List[str]


class TryOnResponse(BaseModel):
    result_image_url: str
