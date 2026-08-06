# WardrobeMax

A mobile-friendly digital wardrobe app. Users upload clothing photos to build
a wardrobe, chat with an AI stylist for occasion-based outfit
recommendations, and visualize outfits on their own photo via virtual
try-on. See [`docs/wardrobe-app-PRD.md`](docs/wardrobe-app-PRD.md) for the
full product spec.

## Tech stack

- **Frontend**: React (Vite), mobile-first responsive, `react-router-dom`,
  `@supabase/supabase-js` for auth, `three` for the landing page's 3D hero.
- **Backend**: FastAPI, talking to Postgres via Supabase (Row Level Security
  scopes every query to the caller's own rows).
- **Auth**: Supabase Auth. Signup/login happen client-side against Supabase
  directly (the backend never sees a password); every protected endpoint
  verifies the resulting bearer token (`backend/app/auth.py`).
- **Database & storage**: Supabase Postgres (`backend/supabase/schema.sql`)
  + Supabase Storage (`wardrobe-images` bucket, per-user folders enforced by
  storage policies).
- **Event-driven jobs**: RabbitMQ + a standalone worker process
  (`backend/worker.py`) — try-on and wardrobe-photo-upload dispatch their
  slow work off the request thread; the `jobs` table is the source of truth
  for status. See "Event-driven jobs" below.
- **Tagging**: Gemini API (vision), with a local Ollama vision model
  (`moondream`) as fallback if Gemini errors. Background removal via
  `rembg`, local, no API key.
- **Chatbot / AI stylist**: Groq API (`openai/gpt-oss-20b`, strict
  `json_schema` structured output), with per-session conversation memory
  (preferences, outfit history, selected color palette) persisted on the
  `chat_sessions` row.
- **Virtual try-on**: CatVTON. Deployed as its own Modal app on a T4 GPU
  (scale-to-zero); falls back to a public Hugging Face Space if
  `TRYON_ENDPOINT_URL` isn't set. See [`ml/tryon/README.md`](ml/tryon/README.md)
  for staging details, latency numbers, and deploy notes.

## Folder structure

| Folder | Purpose |
|---|---|
| [`/frontend`](frontend) | React + Vite app: wardrobe grid, upload, chat UI, try-on UI, auth screens |
| [`/backend`](backend) | FastAPI app (`app/main.py`), Supabase client setup, RabbitMQ publisher (`app/queue_publisher.py`) + worker (`worker.py`) |
| [`/ml/tagging`](ml/tagging) | Clothing photo auto-tagging (type/color/formality/season) + background removal |
| [`/ml/chatbot`](ml/chatbot) | Occasion-based outfit recommendation logic + conversation memory |
| [`/ml/tryon`](ml/tryon) | Virtual try-on via CatVTON (Modal deployment + fallback stub) |
| [`/shared/contracts`](shared/contracts) | JSON schema contracts the frontend/backend/ml modules build against |
| [`/shared/mock-data`](shared/mock-data) | Example data matching the contracts |
| [`/docs`](docs) | Product/planning docs (PRD, DB migrations) |

`backend/app/ml_stubs.py` is the integration seam between the backend and
the three `/ml` modules — despite the filename, it now delegates to the
real implementations (Gemini/Ollama tagging, Groq chatbot, CatVTON try-on),
not mocked data.

## Branches

- `frontend`
- `backend`
- `ml-tagging`
- `ml-chatbot-tryon`

Each branch maps to one area of work, cut from `main`.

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
cp .env.example .env   # fill in SUPABASE_URL / SUPABASE_ANON_KEY (see below)
uvicorn app.main:app --reload

# frontend
cd frontend
npm install
cp .env.example .env   # fill in VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
npm run dev
```

Each `ml/*` module also needs its own `.env` (copy from that folder's
`.env.example`) — see each module's README for which API key it needs and
how to get a free one:

- [`ml/tagging/.env.example`](ml/tagging/.env.example) — `GEMINI_API_KEY`
- [`ml/chatbot/.env.example`](ml/chatbot/.env.example) — `GROQ_API_KEY`
- [`ml/tryon/.env.example`](ml/tryon/.env.example) — no key required for
  the fallback stub; `TRYON_ENDPOINT_URL` + `TRYON_API_KEY` to use the live
  Modal deployment instead

None of these `.env` files are committed (all gitignored) — never paste a
real key into `.env.example` or into a commit.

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
uvicorn app.main:app --reload

# 3. Worker (consumes jobs) -- separate process, same venv
cd backend && source .venv/bin/activate
python worker.py

# 4. Frontend
cd frontend && npm run dev
```

`SUPABASE_SERVICE_ROLE_KEY` (backend's `.env`) is worker-only — the FastAPI
app itself never uses it, only `worker.py` does, since it runs outside any
user's HTTP request and has no bearer token for Row Level Security to key
off. Get it from Project Settings → API Keys in the Supabase dashboard (the
secret/`sb_secret_...` key, not the publishable one) — treat it like a
database root password, never commit it.

`SYNC_TRYON=1` (backend's `.env`) reverts both the try-on and wardrobe-upload
routes to the original fully-inline behavior, as a fallback during this
transition — not meant to be a long-lived toggle.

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
the worker being down, rather than being silently lost:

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

## API overview

Selected routes from `backend/app/main.py` (full list there):

| Area | Routes |
|---|---|
| Users | `GET/PATCH /api/users/me` |
| Wardrobe | `GET/POST /api/wardrobe`, `POST /api/wardrobe/upload`, `PATCH/DELETE /api/wardrobe/{id}` |
| Outfits | `GET/POST /api/outfits` |
| AI stylist | `POST /api/chat/session`, `POST /api/chat/message`, `POST /api/chat/recommend` (+ `/stream` SSE variant), `GET /api/chat/sessions` |
| Color palettes | `POST /api/chat/palettes`, `/select`, `/clear` |
| Virtual try-on | `POST /api/tryon`, `GET /api/tryon/history`, `GET/DELETE /api/tryon/request/{id}` |
| Jobs | `GET /api/jobs/{job_id}` — poll status/result of an async try-on or upload job |

## Testing

Each `ml/*` module has its own test script (`test_tagging.py`,
`test_recommend.py`, and the inline snippet in `ml/tryon/README.md`) — run
these to sanity-check a module in isolation before wiring it into the full
app. There is currently no automated test suite for `/backend` or
`/frontend`; verify changes by running the dev servers and exercising the
flow in-browser.
