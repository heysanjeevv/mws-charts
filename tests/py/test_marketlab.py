"""Market Lab mounted at /lab: sign-in required, same-origin framing, the activity gate and Angel One account binding.
No network: the Lab's background start is replaced by a no-op."""
import time

import pytest
from fastapi.testclient import TestClient

from marketlab import app as LA
from marketlab import gate as G
from marketlab.lab import angel as AN
from server.main import app

H = {"X-Requested-With": "mws"}


@pytest.fixture()
def lab(monkeypatch):
    monkeypatch.setattr(LA, "_ensure_started", lambda: None)
    LA._viewers.clear()
    AN.set_creds(None, None)
    with TestClient(app) as c:
        yield c
    LA._viewers.clear()
    AN.set_creds(None, None)
    G.STOP.clear()


def _user(email):
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"email": email, "password": "password123"}, headers=H)
    assert r.status_code == 200, r.text
    return c


def test_lab_needs_sign_in_and_frames_same_origin(lab):
    assert TestClient(app).get("/lab/smart.html").status_code == 401
    assert TestClient(app).get("/lab/api/rt/status").status_code == 401
    c = _user("lab1@test.local")
    for page in ("/lab/smart.html", "/lab/sector.html"):
        r = c.get(page)
        assert r.status_code == 200 and "api/" in r.text and '"/api/' not in r.text
        assert r.headers["x-frame-options"] == "SAMEORIGIN"
        assert "frame-ancestors 'self'" in r.headers["content-security-policy"]
    assert c.get("/lab/nope.html").status_code == 404
    st = c.get("/lab/api/rt/status").json()
    assert st["state"] in ("off", "no keys", "idle") and st["lab"]["active"]
    main = c.get("/").headers["content-security-policy"]
    assert "frame-src 'self'" in main and "8810" not in main
    assert c.get("/").headers["x-frame-options"] == "DENY"


def test_gate_blocks_when_idle_and_stops():
    G.STOP.clear()
    G._state.update(last=0, streams=0)
    assert not G.active()
    G.touch()
    assert G.active() and G.wait_active()
    G._state["last"] = time.time() - G.IDLE_AFTER - 1
    assert not G.active()
    G.stop()
    assert G.wait_active() is False and G.sleep(5) is False
    G.STOP.clear()


def test_feed_account_is_never_shared(monkeypatch):
    LA._viewers.clear()
    AN.set_creds(None, None)
    creds = {"api_key": "k", "client_code": "c", "mpin": "1", "totp_secret": "JBSWY3DPEHPK3PXP"}
    monkeypatch.setattr(LA, "_best_creds", lambda u: (creds, f"user{u['id']}") if u["id"] in (1, 2) else (None, None))
    a, b, c = ({"id": i, "role": "user"} for i in (1, 2, 3))
    assert LA._admit(a) is None and AN.CREDS["owner"] == "user1"
    assert LA._admit(b) is not None                      # A is watching on A's account
    assert LA._admit(c) is not None
    LA._viewers[1] = time.time() - G.IDLE_AFTER - 1      # A left
    assert LA._admit(b) is None and AN.CREDS["owner"] == "user2" and not AN.HUB
    LA._viewers.clear()
    AN.set_creds(None, None)
