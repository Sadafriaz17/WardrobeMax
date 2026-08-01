"""Manual smoke test: runs recommend_outfit() across a few occasions using
the shared mock wardrobe. Requires GEMINI_API_KEY (see .env.example).

    .venv/bin/python test_recommend.py
"""

import json
import time
from pathlib import Path

from chatbot import recommend_outfit

MOCK_WARDROBE_PATH = (
    Path(__file__).resolve().parents[2] / "shared" / "mock-data" / "mock_wardrobe.json"
)

OCCASIONS = [
    "job interview",
    "casual weekend brunch",
    "beach day in summer",
    "winter dinner party",
]


def main() -> None:
    wardrobe = json.loads(MOCK_WARDROBE_PATH.read_text())
    results = []

    for occasion in OCCASIONS:
        start = time.monotonic()
        result = recommend_outfit(occasion, wardrobe)
        elapsed = time.monotonic() - start

        print(f"\n=== {occasion} ({elapsed:.2f}s) ===")
        print(json.dumps(result, indent=2))
        results.append({"occasion": occasion, "latency_s": round(elapsed, 2), "response": result})

    out_path = Path(__file__).resolve().parent / "test_output.json"
    out_path.write_text(json.dumps(results, indent=2))
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
