import json
from pathlib import Path

SHARED_MOCK_DATA_DIR = Path(__file__).resolve().parents[2] / "shared" / "mock-data"


def load_mock(filename: str):
    with open(SHARED_MOCK_DATA_DIR / filename, "r") as f:
        return json.load(f)
