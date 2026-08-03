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
