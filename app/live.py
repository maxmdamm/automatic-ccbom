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

from . import db

router = APIRouter()
TTL = 25
_lock = threading.Lock()
PRESENCE = {}  # sid -> entry
CHANGES = []  # recent writes: {rev, sid, user, at, project_id, part_id, kind}
REV = {"n": 0}

PATH_PART = re.compile(r"^/api/parts/(\d+)")
PATH_SUB = re.compile(r"^/api/subparts/(\d+)")
PATH_PROJ = re.compile(r"^/api/projects/(\d+)")


def _prune():
    t = time.time()
    for sid in [s for s, e in PRESENCE.items() if t - e["last"] > TTL]:
        PRESENCE.pop(sid, None)


def record_write(request: Request, status: int):
    """Called by middleware after every non-GET /api request."""
    if status >= 400 or not request.url.path.startswith("/api/") or request.url.path.startswith("/api/presence"):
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
        CHANGES.append({"rev": REV["n"], "sid": request.headers.get("x-session") or "", "user": unquote(request.headers.get("x-user") or "").strip()[:60] or "Jemand",
                        "at": time.time(), "project_id": project_id, "part_id": part_id, "kind": kind})
        del CHANGES[:-200]


@router.post("/api/presence")
def heartbeat(body: dict = Body(...)):
    sid = str(body.get("sid") or "")[:64]
    if not sid:
        return {"online": [], "rev": REV["n"], "changes": []}
    since = int(body.get("since") if body.get("since") is not None else -1)
    with _lock:
        _prune()
        prev = PRESENCE.get(sid, {})
        PRESENCE[sid] = {
            "sid": sid,
            "user": (str(body.get("user") or "").strip() or "Gast")[:60],
            "avatar": body.get("avatar") or None,  # reserved for team login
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
        return {"online": online, "rev": REV["n"], "changes": changes, "now": time.time()}


@router.post("/api/presence/leave")
async def leave(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    with _lock:
        PRESENCE.pop(str(body.get("sid") or ""), None)
    return {"ok": True}
