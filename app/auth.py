"""Optional team login via OpenID Connect (Keycloak or any other OIDC provider).

Off by default: without OIDC_ISSUER the app behaves as before (name field, no login).
With OIDC_ISSUER set, every request needs a login session, and the user's name,
e-mail and picture come from the login instead of the X-User header.

Configuration (environment variables):

  OIDC_ISSUER          Issuer URL, e.g. https://keycloak.example.org/realms/lions
                       (the app reads <issuer>/.well-known/openid-configuration)
  OIDC_CLIENT_ID       Client ID of the OIDC client
  OIDC_CLIENT_SECRET   Client secret (confidential client)
  PUBLIC_URL           Public address of this app, e.g. https://ccbom.lionsracing.de
                       The redirect URI is PUBLIC_URL + /auth/callback
  SESSION_SECRET       Long random string that signs the session cookie (keep it stable,
                       the same on every instance)

  OIDC_ALLOWED_GROUPS  Optional, comma-separated. If set, only users who are in at least
                       one of these groups may log in. Empty = every user the IdP accepts.
  OIDC_GROUPS_CLAIM    Name of the claim with the groups (default: groups)
  OIDC_SCOPES          Default: "openid profile email"
  OIDC_SESSION_HOURS   Login lifetime in hours (default 12)
  OIDC_SSO_LOGOUT      "1" (default): logout also ends the Keycloak session.
                       "0": only the app session ends.

  CCBOM_API_TOKENS     Optional personal API tokens for the MCP server (KI access), only used
                       together with OIDC_ISSUER. Format: "Name=token,Name2=token2".
                       The name shows up in the changelog, the edit lock and "online", so use
                       e.g. "Max (KI)". Tokens need at least 24 characters. Send as header
                       "Authorization: Bearer <token>".
                       Tokens may only use GET, HEAD, OPTIONS, POST and PATCH. DELETE, PUT and
                       every other method get 403 on the server, so a token can never delete or
                       replace things, whatever the client promises. Logged-in people are not limited.
"""
import base64
import hmac
import json
import os
from urllib.parse import quote, urlencode

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

ISSUER = os.environ.get("OIDC_ISSUER", "").strip().rstrip("/")
ENABLED = bool(ISSUER)

CLIENT_ID = os.environ.get("OIDC_CLIENT_ID", "").strip()
CLIENT_SECRET = os.environ.get("OIDC_CLIENT_SECRET", "").strip()
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
SESSION_SECRET = os.environ.get("SESSION_SECRET", "")
GROUPS_CLAIM = os.environ.get("OIDC_GROUPS_CLAIM", "groups").strip() or "groups"
SCOPES = os.environ.get("OIDC_SCOPES", "openid profile email").strip()
SESSION_HOURS = float(os.environ.get("OIDC_SESSION_HOURS", "12") or 12)
SSO_LOGOUT = os.environ.get("OIDC_SSO_LOGOUT", "1").strip() != "0"


def _norm_group(g):
    """Keycloak gives group paths like '/Team/Cost'. Compare without leading slash."""
    return str(g).strip().strip("/")


ALLOWED_GROUPS = {_norm_group(g) for g in os.environ.get("OIDC_ALLOWED_GROUPS", "").split(",") if g.strip()}

def _parse_tokens(raw):
    out = {}
    for item in raw.split(","):
        if "=" not in item:
            continue
        name, tok = item.rsplit("=", 1)
        name, tok = name.strip()[:60], tok.strip()
        if name and len(tok) >= 24:
            out[tok] = name
    return out


API_TOKENS = _parse_tokens(os.environ.get("CCBOM_API_TOKENS", ""))

API_TOKEN_METHODS = ("GET", "HEAD", "OPTIONS", "POST", "PATCH")

PUBLIC_PATHS = {"/healthz"}
router = APIRouter()
oauth = None

if ENABLED:
    missing = [k for k, v in (("OIDC_CLIENT_ID", CLIENT_ID), ("OIDC_CLIENT_SECRET", CLIENT_SECRET),
                              ("PUBLIC_URL", PUBLIC_URL), ("SESSION_SECRET", SESSION_SECRET)) if not v]
    if missing:
        raise RuntimeError("OIDC_ISSUER ist gesetzt, aber es fehlen: " + ", ".join(missing))
    if len(SESSION_SECRET) < 32:
        raise RuntimeError("SESSION_SECRET ist zu kurz (mindestens 32 Zeichen, zufällig).")
    from authlib.integrations.starlette_client import OAuth
    oauth = OAuth()
    oauth.register(
        "oidc", client_id=CLIENT_ID, client_secret=CLIENT_SECRET,
        server_metadata_url=ISSUER + "/.well-known/openid-configuration",
        client_kwargs={"scope": SCOPES, "code_challenge_method": "S256"},
    )

REDIRECT_URI = PUBLIC_URL + "/auth/callback"


# ---------------------------------------------------------------- identity helpers
def session_user(request: Request):
    """The logged-in user dict, or None (also None when login is switched off)."""
    if not ENABLED:
        return None
    return request.session.get("user")


def api_user(request: Request):
    """Name of the API token in the Authorization header (MCP server), or None."""
    if not (ENABLED and API_TOKENS):
        return None
    h = request.headers.get("authorization") or ""
    if not h.lower().startswith("bearer "):
        return None
    given = h[7:].strip()
    found = None
    for tok, name in API_TOKENS.items():  # compare against all, constant time each
        if hmac.compare_digest(tok.encode(), given.encode()):
            found = name
    return found


def name_of(request: Request):
    api = getattr(request.state, "api_user", None)
    if api:
        return api
    u = session_user(request)
    return (u or {}).get("name") or None


def avatar_of(request: Request):
    u = session_user(request)
    pic = (u or {}).get("picture") or ""
    return pic if pic.startswith(("https://", "http://")) else None


def public_info(request: Request):
    u = session_user(request)
    if not ENABLED:
        return {"enabled": False}
    return {"enabled": True, "name": (u or {}).get("name"), "email": (u or {}).get("email"),
            "avatar": avatar_of(request), "logout": "/auth/logout"}


# ---------------------------------------------------------------- claims
def _jwt_payload(token):
    try:
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part))
    except Exception:
        return {}


def _groups_from(claims):
    v = claims.get(GROUPS_CLAIM)
    if v is None:
        return None
    if isinstance(v, str):
        v = [v]
    return {_norm_group(x) for x in v if str(x).strip()}


async def _collect_groups(token, claims):
    """Groups can sit in the ID token, the userinfo response or the access token (Keycloak mapper settings)."""
    found = _groups_from(claims)
    if found is None:
        try:
            ui = await oauth.oidc.userinfo(token=token)
            found = _groups_from(dict(ui))
        except Exception:
            found = None
    if found is None and token.get("access_token"):
        found = _groups_from(_jwt_payload(token["access_token"]))
    return found or set()


def _page(title, text, status=200):
    html = f"""<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><body style="font:16px system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#1a1a1a">
<h1 style="font-size:22px">{title}</h1><p>{text}</p><p><a href="/auth/logout">Abmelden</a></p></body></html>"""
    return HTMLResponse(html, status_code=status)


# ---------------------------------------------------------------- routes
@router.get("/healthz")
def healthz():
    return {"ok": True}


@router.get("/auth/login")
async def login(request: Request, next: str = "/"):
    if not ENABLED:
        return RedirectResponse("/")
    # only same-site paths as target, never an absolute URL (open redirect)
    request.session["next"] = next if next.startswith("/") and not next.startswith("//") else "/"
    return await oauth.oidc.authorize_redirect(request, REDIRECT_URI)


@router.get("/auth/callback")
async def callback(request: Request):
    if not ENABLED:
        return RedirectResponse("/")
    from authlib.integrations.base_client.errors import OAuthError
    try:
        token = await oauth.oidc.authorize_access_token(request)
    except OAuthError as e:
        print("OIDC-Fehler:", getattr(e, "error", "") or e)
        request.session.clear()
        return _page("Anmeldung fehlgeschlagen", "Die Anmeldung beim Team-Login ist fehlgeschlagen. Bitte erneut versuchen.", 400)
    claims = dict(token.get("userinfo") or {})
    if ALLOWED_GROUPS:
        groups = await _collect_groups(token, claims)
        if not (groups & ALLOWED_GROUPS):
            who = claims.get("preferred_username") or claims.get("email") or claims.get("sub")
            print(f"OIDC: {who} abgelehnt (keine der erlaubten Gruppen)")
            request.session.clear()
            return _page("Kein Zugriff", "Dein Account ist nicht für das CCBOM-Tool freigeschaltet. Wende dich an das Team.", 403)
    name = (claims.get("name") or claims.get("preferred_username") or claims.get("email") or "Unbekannt")[:60]
    nxt = request.session.pop("next", "/")
    request.session.clear()
    request.session["user"] = {"name": name, "email": claims.get("email") or "", "picture": claims.get("picture") or "", "sub": claims.get("sub")}
    return RedirectResponse(nxt if nxt.startswith("/") and not nxt.startswith("//") else "/")


@router.get("/auth/logout")
async def logout(request: Request):
    if not ENABLED:
        return RedirectResponse("/")
    request.session.clear()
    if SSO_LOGOUT:
        try:
            meta = await oauth.oidc.load_server_metadata()
            end = meta.get("end_session_endpoint")
            if end:
                return RedirectResponse(end + "?" + urlencode({"client_id": CLIENT_ID, "post_logout_redirect_uri": PUBLIC_URL + "/"}))
        except Exception:
            pass
    return RedirectResponse("/")


# ---------------------------------------------------------------- gate + session
async def gate(request: Request, call_next):
    """Everything except /auth/* and /healthz needs a login."""
    path = request.url.path
    if not ENABLED or path in PUBLIC_PATHS or path.startswith("/auth/"):
        return await call_next(request)
    api = api_user(request) if path.startswith("/api/") else None
    if api:  # token of the MCP server: no session, no browser origin check
        if request.method not in API_TOKEN_METHODS:
            return JSONResponse({"detail": f"Mit einem API-Token ist {request.method} nicht erlaubt (nur lesen, anlegen und ändern, kein Löschen)."},
                                status_code=403, headers={"Allow": ", ".join(API_TOKEN_METHODS)})
        request.state.api_user = api
        return await call_next(request)
    if not request.session.get("user"):
        if path.startswith("/api/"):
            return JSONResponse({"detail": "Nicht angemeldet."}, status_code=401)
        return RedirectResponse("/auth/login?next=" + quote(path))
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") != PUBLIC_URL:
            return JSONResponse({"detail": "Anfrage von fremder Herkunft abgelehnt."}, status_code=403)
    return await call_next(request)


def install(app):
    """Call last, after all other middleware: the session must wrap the gate."""
    app.include_router(router)
    if not ENABLED:
        return
    from starlette.middleware.sessions import SessionMiddleware
    app.middleware("http")(gate)
    app.add_middleware(SessionMiddleware, secret_key=SESSION_SECRET, session_cookie="ccbom_session",
                       max_age=int(SESSION_HOURS * 3600), same_site="lax", https_only=PUBLIC_URL.startswith("https://"))
