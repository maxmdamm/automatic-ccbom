"""Login gate: API tokens (MCP server) may read, create and change, but never DELETE or PUT.
People with a login session are not limited.  Run:  python -m pytest tests -q"""
import base64
import json
import os
import tempfile

TOKEN = "t" * 32
SECRET = "s" * 40
_tmp = tempfile.mkdtemp()
os.environ.update({
    "CCBOM_DB": os.path.join(_tmp, "ccbom.sqlite"),
    "OIDC_ISSUER": "https://idp.invalid/realms/test", "OIDC_CLIENT_ID": "x", "OIDC_CLIENT_SECRET": "y",
    "PUBLIC_URL": "https://ccbom.test", "SESSION_SECRET": SECRET,
    "CCBOM_API_TOKENS": f"Test (KI)={TOKEN}",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from itsdangerous import TimestampSigner  # noqa: E402

from app.server import app  # noqa: E402

BEARER = {"Authorization": "Bearer " + TOKEN}


def session_cookie():
    """A signed session like the one the login creates (same format as Starlette's SessionMiddleware)."""
    data = base64.b64encode(json.dumps({"user": {"name": "Max", "email": "", "picture": "", "sub": "1"}}).encode())
    return TimestampSigner(SECRET).sign(data).decode()


@pytest.fixture()
def client():
    with TestClient(app, base_url="https://ccbom.test") as c:
        yield c


@pytest.fixture()
def pid(client):
    r = client.post("/api/projects", json={"name": "Gate"}, headers=BEARER)
    assert r.status_code == 200
    return r.json()["id"]


def human(client):
    client.cookies.set("ccbom_session", session_cookie())
    return client


def test_no_login_is_401(client, pid):
    assert client.get("/api/projects").status_code == 401
    assert client.delete(f"/api/projects/{pid}").status_code == 401
    assert client.get("/api/projects", headers={"Authorization": "Bearer " + "x" * 32}).status_code == 401


def test_token_get_post_patch_ok(client, pid):
    assert client.get("/api/projects", headers=BEARER).status_code == 200
    assert client.post("/api/projects", json={"name": "Zwei"}, headers=BEARER).status_code == 200
    assert client.patch(f"/api/projects/{pid}", json={"name": "Neu"}, headers=BEARER).status_code == 200


def test_token_delete_and_put_are_403(client, pid):
    for r in (client.delete(f"/api/projects/{pid}", headers=BEARER),
              client.put(f"/api/projects/{pid}/targets", json={}, headers=BEARER)):
        assert r.status_code == 403
        assert "nicht erlaubt" in r.json()["detail"]
        assert r.headers["allow"] == "GET, HEAD, OPTIONS, POST, PATCH"
    # nothing was deleted
    assert any(p["id"] == pid for p in client.get("/api/projects", headers=BEARER).json())


def test_human_session_unchanged(client, pid):
    human(client)
    assert client.put(f"/api/projects/{pid}/targets", json={}).status_code == 200
    assert client.delete(f"/api/projects/{pid}").status_code == 200


def test_human_origin_check_still_applies(client, pid):
    human(client)
    r = client.patch(f"/api/projects/{pid}", json={"name": "x"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
