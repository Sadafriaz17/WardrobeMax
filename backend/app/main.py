from fastapi import FastAPI, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from typing import List

from app.mock_data import load_mock
from app.schemas import (
    WardrobeItem,
    OccasionRequest,
    ChatbotResponse,
    TryOnRequest,
    TryOnResponse,
)

app = FastAPI(title="WardrobeMax API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/wardrobe", response_model=List[WardrobeItem])
def get_wardrobe():
    return load_mock("mock_wardrobe.json")


@app.post("/wardrobe", response_model=WardrobeItem)
def upload_wardrobe_item(image: UploadFile = File(...)):
    # Not connected to real tagging/database yet — echoes the first mock item.
    mock_items = load_mock("mock_wardrobe.json")
    return mock_items[0]


@app.post("/chatbot/recommend", response_model=ChatbotResponse)
def recommend_outfit(request: OccasionRequest):
    return load_mock("mock_chatbot_response.json")


@app.post("/tryon", response_model=TryOnResponse)
def try_on(request: TryOnRequest):
    return load_mock("mock_tryon_response.json")
