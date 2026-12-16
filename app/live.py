"""Live collaboration: who is online, where they are, and a change feed.

Kept in memory (single server process). Clients send a heartbeat every few seconds;
an entry disappears ~25 s after the last one. Every successful write bumps a revision
so other clients know when to refresh.

Identity today = the name typed in the sidebar. When the team login (SSO) arrives,
`user`, `email` and `avatar` come from the login instead (see BACKLOG.md).
"""
import re
import threading
from urllib.parse import unquote
import time

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse

from . import auth, db

router = APIRouter()
TTL = 25
_lock = threading.Lock()
PRESENCE = {}  # sid -> entry
CHANGES = []  # recent writes: {rev, sid, user, at, project_id, part_id, kind}
REV = {"n": 0}
LOCKS = {}  # part_id -> {sid, user, last}: one editor per part at a time
LOCK_TTL = 30  # seconds without a heartbeat from the holder; the heartbeat (every 4 s) renews it

PATH_PART = re.compile(r"^/api/parts/(\d+)")
PATH_SUB = re.compile(r"^/api/subparts/(\d+)")
PATH_PROJ = re.compile(r"^/api/projects/(\d+)")


def _prune():
    t = time.time()
    for sid in [s for s, e in PRESENCE.items() if t - e["last"] > TTL]:
        PRESENCE.pop(sid, None)


def _prune_locks():
    t = time.time()
    for pid in [k for k, v in LOCKS.items() if t - v["last"] > LOCK_TTL]:
        LOCKS.pop(pid, None)


def _who(request: Request):
    if auth.ENABLED:
        return auth.name_of(request) or "Jemand"
    return unquote(request.headers.get("x-user") or "").strip()[:60] or "Jemand"


def _part_of(path: str):
    m = PATH_PART.match(path)
    if m:
        return int(m.group(1))
    m = PATH_SUB.match(path)
    if m:
        con = db.connect()
        try:
            r = con.execute("SELECT part_id FROM subparts WHERE id=?", (int(m.group(1)),)).fetchone()
            return r["part_id"] if r else None
        finally:
            con.close()
    return None


def check_write(request: Request):
    """Middleware hook: returns a 423 response if another tab holds the edit lock for the part this write touches."""
    if request.method == "GET" or request.url.path.endswith(("/lock", "/unlock")):
        return None
    part_id = _part_of(request.url.path)
    if not part_id:
        return None
    sid = request.headers.get("x-session") or ""
    with _lock:
        _prune_locks()
        lk = LOCKS.get(part_id)
        if lk and lk["sid"] != sid:
            return JSONResponse({"detail": f"{lk['user']} bearbeitet dieses Part gerade. Du kannst es ansehen, aber erst speichern, wenn {lk['user']} fertig ist."}, status_code=423)
    return None


def record_write(request: Request, status: int):
    """Called by middleware after every non-GET /api request."""
    if status >= 400 or not request.url.path.startswith("/api/") or request.url.path.startswith("/api/presence") or request.url.path.endswith(("/lock", "/unlock")):
        return
    path = request.url.path
    part_id = project_id = None
    m = PATH_PART.match(path)
    if m:
        part_id = int(m.group(1))
    m = PATH_SUB.match(path)
    if m:
        con = db.connect()
        try:
            r = con.execute("SELECT part_id FROM subparts WHERE id=?", (int(m.group(1)),)).fetchone()
            part_id = r["part_id"] if r else None
        finally:
            con.close()
    m = PATH_PROJ.match(path)
    if m:
        project_id = int(m.group(1))
    if part_id and not project_id:
        con = db.connect()
        try:
            r = con.execute("SELECT project_id FROM parts WHERE id=?", (part_id,)).fetchone()
            project_id = r["project_id"] if r else None
        finally:
            con.close()
    kind = "library" if "/library" in path or "/settings" in path else "import" if path.endswith("/import") else "data"
    with _lock:
        REV["n"] += 1
        CHANGES.append({"rev": REV["n"], "sid": request.headers.get("x-session") or "", "user": (auth.name_of(request) if auth.ENABLED else unquote(request.headers.get("x-user") or "").strip()[:60]) or "Jemand",
                        "at": time.time(), "project_id": project_id, "part_id": part_id, "kind": kind})
        del CHANGES[:-200]


@router.post("/api/presence")
def heartbeat(request: Request, body: dict = Body(...)):
    sid = str(body.get("sid") or "")[:64]
    if not sid:
        return {"online": [], "rev": REV["n"], "changes": [], "locks": {}}
    since = int(body.get("since") if body.get("since") is not None else -1)
    with _lock:
        _prune()
        _prune_locks()
        for lk in LOCKS.values():
            if lk["sid"] == sid:
                lk["last"] = time.time()
        prev = PRESENCE.get(sid, {})
        PRESENCE[sid] = {
            "sid": sid,
            "user": ((auth.name_of(request) if auth.ENABLED else str(body.get("user") or "").strip()) or "Gast")[:60],
            "avatar": auth.avatar_of(request) if auth.ENABLED else None,
            "project_id": body.get("project_id"),
            "view": str(body.get("view") or "")[:40],
            "where": str(body.get("where") or "")[:120],
            "part_id": body.get("part_id"),
            "editing": bool(body.get("editing")),
            "since": prev.get("since") or time.time(),
            "last": time.time(),
        }
        online = sorted(PRESENCE.values(), key=lambda e: e["since"])
        changes = [c for c in CHANGES if c["rev"] > since and c["sid"] != sid] if since >= 0 else []
        return {"online": online, "rev": REV["n"], "changes": changes, "now": time.time(),
                "locks": {str(k): {"user": v["user"], "sid": v["sid"]} for k, v in LOCKS.items()}}


@router.post("/api/presence/leave")
async def leave(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    sid = str(body.get("sid") or "")
    with _lock:
        PRESENCE.pop(sid, None)
        for pid in [k for k, v in LOCKS.items() if v["sid"] == sid]:
            LOCKS.pop(pid, None)
    return {"ok": True}


@router.post("/api/parts/{part_id}/lock")
def lock_part(part_id: int, request: Request):
    """Take the edit lock for a part. 423 + holder name if someone else has it."""
    sid = request.headers.get("x-session") or ""
    if not sid:
        return JSONResponse({"detail": "Sitzung fehlt."}, status_code=400)
    with _lock:
        _prune_locks()
        lk = LOCKS.get(part_id)
        if lk and lk["sid"] != sid:
            return JSONResponse({"detail": f"{lk['user']} bearbeitet dieses Part gerade.", "holder": lk["user"]}, status_code=423)
        LOCKS[part_id] = {"sid": sid, "user": _who(request), "last": time.time()}
    return {"ok": True}


@router.post("/api/parts/{part_id}/unlock")
def unlock_part(part_id: int, request: Request):
    sid = request.headers.get("x-session") or ""
    with _lock:
        lk = LOCKS.get(part_id)
        if lk and lk["sid"] == sid:
            LOCKS.pop(part_id, None)
    return {"ok": True}
