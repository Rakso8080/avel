"""Tests for environment persistence: wallpaper upload rules and preference merge."""
from __future__ import annotations

import base64
import uuid

from fastapi.testclient import TestClient

from app.database import SessionLocal, init_db
from app.main import app
from app.models import User, UserWallpaper

init_db()

PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def _client() -> tuple[TestClient, str, int]:
    client = TestClient(app)
    email = f"env-{uuid.uuid4().hex[:10]}@avel.local"
    res = client.post("/api/auth/register", json={"name": "Env Tester", "email": email, "password": "test-pass-1234"})
    assert res.status_code in (200, 201), res.text
    token = res.json()["token"]
    return client, token, res.json()["user"]["id"]


def _cleanup(user_ids: list[int]) -> None:
    db = SessionLocal()
    try:
        for uid in user_ids:
            db.query(UserWallpaper).filter(UserWallpaper.user_id == uid).delete()
            user = db.query(User).filter(User.id == uid).first()
            if user:
                db.delete(user)
        db.commit()
    finally:
        db.close()


def test_wallpaper_roundtrip_and_delete() -> None:
    client, token, uid = _client()
    headers = {"Authorization": f"Bearer {token}"}
    try:
        empty = client.get("/api/users/me/wallpaper", headers=headers)
        assert empty.status_code == 200 and empty.json()["wallpaper"] is None

        data_url = "data:image/png;base64," + base64.b64encode(PNG_1PX).decode()
        put = client.put("/api/users/me/wallpaper", headers=headers, json={"image": data_url, "width": 1, "height": 1})
        assert put.status_code == 200, put.text
        assert put.json()["wallpaper"]["width"] == 1
        assert put.json()["wallpaper"]["bytes"] == len(PNG_1PX)

        got = client.get("/api/users/me/wallpaper", headers=headers)
        assert got.status_code == 200
        assert got.json()["wallpaper"]["image"] == data_url
        assert got.json()["wallpaper"]["mime"] == "image/png"

        removed = client.delete("/api/users/me/wallpaper", headers=headers)
        assert removed.status_code == 204
        assert client.get("/api/users/me/wallpaper", headers=headers).json()["wallpaper"] is None
    finally:
        _cleanup([uid])


def test_wallpaper_rejects_bad_payloads() -> None:
    client, token, uid = _client()
    headers = {"Authorization": f"Bearer {token}"}
    try:
        not_image = client.put("/api/users/me/wallpaper", headers=headers, json={"image": "data:text/plain;base64,aGVsbG8="})
        assert not_image.status_code == 400

        wrong_magic = client.put(
            "/api/users/me/wallpaper",
            headers=headers,
            json={"image": "data:image/png;base64," + base64.b64encode(b"not a png file").decode()},
        )
        assert wrong_magic.status_code == 400

        bad_base64 = client.put("/api/users/me/wallpaper", headers=headers, json={"image": "data:image/png;base64,@@@"})
        assert bad_base64.status_code == 400

        svg = client.put(
            "/api/users/me/wallpaper",
            headers=headers,
            json={"image": "data:image/svg+xml;base64," + base64.b64encode(b"<svg/>").decode()},
        )
        assert svg.status_code == 400

        big = b"\x89PNG\r\n\x1a\n" + b"0" * 4_000_001
        too_big = client.put(
            "/api/users/me/wallpaper",
            headers=headers,
            json={"image": "data:image/png;base64," + base64.b64encode(big).decode()},
        )
        assert too_big.status_code == 413
    finally:
        _cleanup([uid])


def test_environment_preferences_merge_and_size_limit() -> None:
    client, token, uid = _client()
    headers = {"Authorization": f"Bearer {token}"}
    try:
        config = {
            "environment": {
                "config": {
                    "preset": "aurora",
                    "background": {"type": "gradient", "gradient": {"kind": "linear", "angle": 140, "stops": [{"color": "#060913", "position": 0}]}},
                    "glass": {"material": "frosted", "transparency": 0.4, "refraction": 0.6},
                },
                "saved": [{"id": "p1", "name": "Trading Setup", "workspaceId": "ws-1", "config": {"preset": "obsidian"}}],
            }
        }
        res = client.put("/api/users/me/preferences", headers=headers, json=config)
        assert res.status_code == 200, res.text
        stored = res.json()["preferences"]["environment"]
        assert stored["config"]["preset"] == "aurora"
        assert stored["saved"][0]["workspaceId"] == "ws-1"

        # A second partial patch keeps the saved presets (deep merge).
        res2 = client.put("/api/users/me/preferences", headers=headers, json={"environment": {"config": {"preset": "pearl"}}})
        assert res2.status_code == 200
        stored2 = res2.json()["preferences"]["environment"]
        assert stored2["config"]["preset"] == "pearl"
        assert stored2["config"]["glass"]["material"] == "frosted"
        assert stored2["saved"][0]["name"] == "Trading Setup"

        me = client.get("/api/auth/me", headers=headers).json()
        assert me["preferences"]["environment"]["config"]["preset"] == "pearl"

        too_big = client.put("/api/users/me/preferences", headers=headers, json={"blob": "x" * 260_000})
        assert too_big.status_code == 400
    finally:
        _cleanup([uid])
