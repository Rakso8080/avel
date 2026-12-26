"""Tests for journal image attachments: validation, persistence and migration.

Uses an isolated in-memory SQLite database and a minimal FastAPI app that only
mounts the journal router, so no server, network or shared data file is touched.
"""
from __future__ import annotations

import base64

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.deps import get_current_user
from app.models import User
from app.routers.workspace import journal_router

# 1x1 transparent PNG.
TINY_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
PNG_DATA_URL = f"data:image/png;base64,{TINY_PNG_B64}"


def attachment(name: str = "chart.png", mime: str = "image/png", data: str = PNG_DATA_URL, caption: str = "") -> dict:
    return {"name": name, "mime": mime, "data": data, "caption": caption}


@pytest.fixture()
def client():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(engine)
    seed = TestingSession()
    user = User(email="journal-tester@example.com", name="Journal Tester", password_hash="x", preferences={})
    seed.add(user)
    seed.commit()
    user_id = user.id
    seed.close()

    def override_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    def override_user(db: Session = Depends(get_db)) -> User:
        current = db.get(User, user_id)
        if current is None:  # pragma: no cover
            raise RuntimeError("test user missing")
        return current

    app = FastAPI()
    app.include_router(journal_router)
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    with TestClient(app) as test_client:
        yield test_client


def test_entry_without_attachments_returns_empty_list(client):
    res = client.post("/api/journal", json={"title": "Plain note", "body": "No images here."})
    assert res.status_code == 201, res.text
    assert res.json()["attachments"] == []
    listed = client.get("/api/journal").json()
    assert listed["entries"][0]["attachments"] == []


def test_create_list_and_update_attachments(client):
    payload = {
        "title": "NVDA breakout",
        "symbol": "NVDA",
        "attachments": [
            attachment(caption="Daily chart"),
            attachment(name="screenshot.png", caption=""),
        ],
    }
    res = client.post("/api/journal", json=payload)
    assert res.status_code == 201, res.text
    created = res.json()
    entry_id = created["id"]
    assert len(created["attachments"]) == 2
    assert created["attachments"][0] == {"name": "chart.png", "mime": "image/png", "data": PNG_DATA_URL, "caption": "Daily chart"}
    assert created["attachments"][1]["name"] == "screenshot.png"

    listed = client.get("/api/journal").json()
    assert listed["count"] == 1
    assert len(listed["entries"][0]["attachments"]) == 2

    # A PATCH that omits `attachments` keeps the stored images.
    res = client.patch(f"/api/journal/{entry_id}", json={"body": "Updated notes"})
    assert res.status_code == 200, res.text
    assert len(res.json()["attachments"]) == 2

    # A PATCH with an explicit list replaces it.
    res = client.patch(f"/api/journal/{entry_id}", json={"attachments": [attachment(name="new.png", caption="Replacement")]})
    assert res.status_code == 200, res.text
    assert [a["name"] for a in res.json()["attachments"]] == ["new.png"]

    # An empty list clears the images.
    res = client.patch(f"/api/journal/{entry_id}", json={"attachments": []})
    assert res.status_code == 200, res.text
    assert res.json()["attachments"] == []
    assert client.get("/api/journal").json()["entries"][0]["attachments"] == []


def test_rejects_unsupported_mime(client):
    svg_data = "data:image/svg+xml;base64," + base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode()
    res = client.post("/api/journal", json={"title": "Bad type", "attachments": [attachment(name="x.svg", mime="image/svg+xml", data=svg_data)]})
    assert res.status_code == 400
    assert "PNG, JPEG, WebP or GIF" in res.json()["detail"]
    res = client.post("/api/journal", json={"title": "Bad type", "attachments": [attachment(name="x.pdf", mime="application/pdf")]})
    assert res.status_code == 400


def test_rejects_oversized_image(client):
    raw = b"\x89PNG\r\n\x1a\n" + b"0" * 1_600_000
    big_data = "data:image/png;base64," + base64.b64encode(raw).decode()
    res = client.post("/api/journal", json={"title": "Too big", "attachments": [attachment(name="big.png", data=big_data)]})
    assert res.status_code == 400
    assert "1.5 MB" in res.json()["detail"]
    assert client.get("/api/journal").json()["count"] == 0


def test_rejects_malformed_or_mismatched_data(client):
    cases = [
        attachment(data="not-a-data-url"),
        attachment(data="data:image/png;base64,***not-base64***"),
        attachment(data="data:image/jpeg;base64," + TINY_PNG_B64),  # prefix does not match mime
        attachment(mime="image/webp", data="data:image/webp;base64," + base64.b64encode(b"hello world").decode()),  # not a real image
        attachment(name="", data=PNG_DATA_URL),
        attachment(caption="x" * 161),
    ]
    for item in cases:
        res = client.post("/api/journal", json={"title": "Bad attachment", "attachments": [item]})
        assert res.status_code == 400, f"expected 400 for {item.get('name')!r}/{item.get('mime')!r}, got {res.status_code}"
    assert client.get("/api/journal").json()["count"] == 0


def test_rejects_more_than_three_attachments(client):
    res = client.post("/api/journal", json={"title": "Too many", "attachments": [attachment(name=f"img{i}.png") for i in range(4)]})
    assert res.status_code == 400
    assert "at most 3" in res.json()["detail"]
    assert client.get("/api/journal").json()["count"] == 0


def test_lightweight_migration_adds_attachments_column(tmp_path, monkeypatch):
    from app import database as db_mod

    legacy_engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with legacy_engine.begin() as conn:
        conn.execute(text("CREATE TABLE journal_entries (id INTEGER PRIMARY KEY, title VARCHAR(200))"))
    monkeypatch.setattr(db_mod, "engine", legacy_engine)

    db_mod._run_lightweight_migrations()
    columns = {c["name"] for c in inspect(legacy_engine).get_columns("journal_entries")}
    assert "attachments" in columns

    # Idempotent: a second run must not fail when the column already exists.
    db_mod._run_lightweight_migrations()
    assert "attachments" in {c["name"] for c in inspect(legacy_engine).get_columns("journal_entries")}
