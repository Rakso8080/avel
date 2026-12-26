"""HTTP fallback for realtime events.

Some networks and preview proxies block WebSocket upgrades. The frontend polls
this endpoint with the same bearer token when its socket cannot connect, and
receives the exact same event envelopes the WebSocket would have delivered.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query

from ..deps import CurrentUser
from ..ws import manager

router = APIRouter(prefix="/api", tags=["realtime"])


@router.get("/events/poll")
def poll_events(user: CurrentUser, since: int | None = Query(default=None, ge=0)) -> dict[str, Any]:
    events, last_seq = manager.poll(user.id, since)
    return {"events": events, "last_seq": last_seq, "transport": "poll"}
