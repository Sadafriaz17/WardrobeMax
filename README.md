# WardrobeMax

A mobile-friendly digital wardrobe app. Users upload clothing photos to build
a wardrobe, chat with an AI assistant for occasion-based outfit
recommendations, and visualize outfits on their own photo via virtual
try-on. See `docs/wardrobe-app-PRD.md` for the full product spec.

## Tech stack

- Frontend: React (Vite), mobile-first responsive
- Backend: FastAPI
- Database: MySQL
- Tagging & chatbot: Gemini API (vision + tool-calling), with local Ollama
  vision model as fallback
- Virtual try-on: CatVTON, self-hosted on Google Colab, exposed via ngrok

## Folder structure

| Folder | Owner | Purpose |
|---|---|---|
| `/frontend` | Frontend dev | React + Vite app: wardrobe grid, upload, chat UI, try-on UI |
| `/backend` | Backend dev | FastAPI app: wardrobe/chatbot/tryon routes, MySQL integration |
| `/ml/tagging` | ML dev 1 | Clothing photo auto-tagging (type/color/formality/season) |
| `/ml/chatbot` | ML dev 1 (or split) | Occasion-based outfit recommendation logic |
| `/ml/tryon` | ML dev 2 | Virtual try-on via CatVTON on Colab |
| `/shared/contracts` | Whole team (read-only) | JSON schema contracts everyone builds against |
| `/shared/mock-data` | Whole team (read-only) | Example data matching the contracts, for building before real integrations exist |
| `/docs` | Whole team | Product/planning docs (PRD, sprint plan, etc.) |

Assign `/ml/tagging`, `/ml/chatbot`, and `/ml/tryon` across your 2 ML team
members however fits your team best — the folder split above is a starting
point, not a hard rule.

## Branches

- `frontend`
- `backend`
- `ml-tagging`
- `ml-chatbot-tryon`

Each branch is cut from `main` and maps to one person's area of work.

## Collaboration rule

**Each person only modifies files inside their own folder(s).** You may
read `/shared/contracts` and `/shared/mock-data` at any time, but never
edit them directly on your branch.

**Any change to `/shared/contracts` must be discussed with the whole team
first** — these are the interface contracts every other folder builds
against, and an unannounced change will silently break someone else's work.
Propose the change, agree on it as a team, then have one person update it
on `main` and let everyone rebase/pull.

## Getting started

```bash
# python deps -- one shared venv for the backend + every ml/* module (the
# backend imports ml/chatbot, ml/tagging, and ml/tryon directly into its
# own process, so they need to live in the same environment anyway)
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# backend
cd backend
uvicorn app.main:app --reload

# frontend
cd frontend
npm install
cp .env.example .env
npm run dev
```
