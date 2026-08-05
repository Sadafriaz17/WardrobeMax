import os
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY")

if not SUPABASE_URL or not SUPABASE_ANON_KEY:
    raise RuntimeError(
        "SUPABASE_URL and SUPABASE_ANON_KEY must be set in backend/.env -- "
        "see Project Settings -> API Keys in the Supabase dashboard. Use the "
        "publishable/anon key here, never the secret key (it bypasses RLS)."
    )


def get_anon_client() -> Client:
    """A fresh, unauthenticated Supabase client. Callers must call
    .postgrest.auth(<user's access token>) on it before running any table()
    query -- see app/auth.py's get_current_user -- otherwise Row Level
    Security policies will match no rows for every query."""
    return create_client(SUPABASE_URL, SUPABASE_ANON_KEY)


# Service-role key: only for backend/worker.py. The worker runs outside any
# HTTP request, so it has no user bearer token to scope RLS with the way
# get_anon_client() + auth.py's per-request re-auth does -- this client
# bypasses RLS entirely instead. Every query the worker makes MUST filter by
# user_id itself (taken from the job payload) since Postgres will no longer
# do it automatically. Never import this into anything that handles a
# request directly (main.py, auth.py) -- that path stays on the anon key.
def get_service_client() -> Client:
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not service_key:
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY must be set in backend/.env for the "
            "worker -- see Project Settings -> API Keys in the Supabase "
            "dashboard (the secret/service_role key, not the publishable one)."
        )
    return create_client(SUPABASE_URL, service_key)
