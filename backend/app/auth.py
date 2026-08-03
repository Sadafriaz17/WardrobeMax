"""
app/auth.py — Supabase Auth verification.

Signup/login now happen client-side via supabase-js directly against
Supabase Auth (see frontend/src/context/AuthContext.jsx) -- this backend
never sees a password. Every protected endpoint instead receives the
resulting Supabase access token as `Authorization: Bearer <token>`, which
this module verifies and turns into a Supabase client authenticated as that
user, so downstream table() queries run under Postgres Row Level Security
scoped to their own rows.
"""
from dataclasses import dataclass
from typing import Optional

from fastapi import Header, HTTPException, status
from supabase import Client

from app.database import get_anon_client


@dataclass
class CurrentUser:
    # The caller's public.users row (id, username, email, style_preference, ...)
    profile: dict
    # A Supabase client authenticated as this user -- use this for every
    # table() query in the endpoint, not get_anon_client(), or RLS will
    # silently return zero rows.
    db: Client


def get_current_user(authorization: Optional[str] = Header(default=None)) -> CurrentUser:
    """Resolve the logged-in user from the bearer token, or raise 401."""
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not authorization or not authorization.lower().startswith("bearer "):
        raise credentials_error

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise credentials_error

    client = get_anon_client()
    try:
        auth_response = client.auth.get_user(token)
    except Exception:
        raise credentials_error
    if not auth_response or not auth_response.user:
        raise credentials_error

    # From this point on, this client's table() AND storage calls run as
    # the authenticated user, which is what makes RLS scope them to their
    # own rows/objects instead of the anon role (which owns none).
    #
    # NOTE: client.postgrest.auth(token) would only patch the postgrest
    # sub-client's own headers -- .storage is a separate lazily-built
    # sub-client that reads client.options.headers at construction time, so
    # it'd silently stay on the anon key if we used that. Setting the
    # header here, before either sub-client has been touched, means both
    # pick up the right Authorization header when first accessed.
    client.options.headers["Authorization"] = f"Bearer {token}"

    # Not .single() -- that raises on zero rows instead of returning an
    # empty list, which would surface as a 500 instead of the clean 404 below.
    profile_res = client.table("users").select("*").eq("id", auth_response.user.id).execute()
    if not profile_res.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                "No profile row found for this account -- the "
                "on_auth_user_created trigger (see backend/supabase/schema.sql) "
                "may not have run."
            ),
        )

    return CurrentUser(profile=profile_res.data[0], db=client)
