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

## Event-driven jobs (RabbitMQ)

Try-on and wardrobe-photo-upload both dispatch their slow work (the Modal
GPU call; background-removal + auto-tagging) to a separate worker process
over RabbitMQ instead of blocking the request. The `jobs` table is the
source of truth for status — RabbitMQ is transport only.

### Running it locally

Four terminals, in order:

```bash
# 1. Broker
docker compose up -d
# Management UI: http://localhost:15672 (guest/guest)

# 2. Backend (publishes jobs)
cd backend && source .venv/bin/activate
cp .env.example .env   # fill in SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY
uvicorn app.main:app --reload

# 3. Worker (consumes jobs) -- separate process, same venv
cd backend && source .venv/bin/activate
python worker.py

# 4. Frontend
cd frontend && npm run dev
```

`SUPABASE_SERVICE_ROLE_KEY` (step 2's `.env`) is worker-only — the FastAPI
app itself never uses it, only `worker.py` does, since it runs outside any
user's HTTP request and has no bearer token for Row Level Security to key
off. Get it from Project Settings → API Keys in the Supabase dashboard (the
secret/`sb_secret_...` key, not the publishable one) — treat it like a
database root password, never commit it.

`SYNC_TRYON=1` (either `.env`) reverts both routes to the original
fully-inline behavior, as a fallback during this transition — not meant to
be a long-lived toggle.

### Watching a job flow through RabbitMQ

Submit a try-on or wardrobe upload through the app, then open
`localhost:15672` → **Queues and Streams**. You'll see `tryon.jobs` and
`item.jobs`. Click into whichever one you just used — **Messages → Ready**
ticks up the instant the backend publishes, and back down to 0 the instant
the worker acks it; **Unacked** shows 1 while the worker is actively
working the message (a 2-garment try-on sits at Unacked:1 for ~2 minutes
against the live Modal deployment — that's real inference time, not a
stall).

### Kill-the-worker durability demo

This is the actual proof that the architecture is real — a job survives
the worker being down, rather than being silently lost. Reproduced for
real while building this (using the cheaper upload path so it doesn't
burn Modal GPU time to rehearse — the mechanism is identical for a
try-on job):

1. **Stop the worker** — `Ctrl+C` in its terminal (or `kill -INT <pid>`).
   It logs `shutdown signal ... received -- finishing in-flight message,
   then stopping` and exits cleanly.
2. **Submit a job** (upload a photo, or start a try-on) with the worker
   still down. The request returns immediately (`{job_id, status:
   "queued"}`) — the API doesn't know or care that nothing is consuming
   yet.
3. **Open the management UI**, the relevant queue (`item.jobs` or
   `tryon.jobs`) shows **Ready: 1** — the message is sitting there,
   durable, on disk, with zero consumers attached.
4. **Start the worker** (`python worker.py`). Within moments it connects,
   the queue's **Ready** count drops to 0 as **Unacked** briefly ticks to
   1, then both settle back to 0 once the job completes. `GET
   /api/jobs/{job_id}` (or the item/try-on itself in the app) now shows
   the finished result.

No message was lost, no manual intervention needed beyond starting the
worker back up — that's the durability + decoupling this whole thing is
for.

### Moving to production

`RABBITMQ_URL` swaps to a hosted broker (e.g. CloudAMQP) and `worker.py`
runs as its own long-lived process on the host — both are config changes,
not code changes.
