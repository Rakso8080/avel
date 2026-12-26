"""In-process realtime hub: WebSocket push plus a short per-user event log.

Events are delivered only to the authenticated user's sockets. The AI
orchestrator, alert evaluator and paper-trading engine publish real events here;
the visual AI brain on the client renders from these events, never from timers.

Every event is also appended to a bounded per-user ring buffer with a sequence
number. Clients on networks that block WebSocket upgrades can poll
``GET /api/events/poll?since=<seq>`` and receive the same events in order.
"""
from __future__ import annotations

import asyncio
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

EVENT_LOG_SIZE = 400


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[int, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()
        self._background_tasks: set[asyncio.Task] = set()
        self._events: dict[int, deque[dict[str, Any]]] = {}
        self._seq = 0

    async def connect(self, user_id: int, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections[user_id].add(websocket)

    async def disconnect(self, user_id: int, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections[user_id].discard(websocket)
            if not self._connections[user_id]:
                self._connections.pop(user_id, None)

    def online_users(self) -> list[int]:
        return list(self._connections.keys())

    def connection_count(self) -> int:
        return sum(len(s) for s in self._connections.values())

    def _record(self, user_id: int, message: dict[str, Any]) -> dict[str, Any]:
        self._seq += 1
        item = dict(message)
        item["seq"] = self._seq
        buf = self._events.get(user_id)
        if buf is None:
            buf = deque(maxlen=EVENT_LOG_SIZE)
            self._events[user_id] = buf
        buf.append(item)
        return item

    async def send(self, user_id: int, message: dict[str, Any]) -> None:
        item = self._record(user_id, message)
        async with self._lock:
            sockets = list(self._connections.get(user_id, ()))
        if not sockets:
            return
        dead: list[WebSocket] = []
        for socket in sockets:
            try:
                await socket.send_json(item)
            except Exception:  # connection closed mid-send
                dead.append(socket)
        if dead:
            async with self._lock:
                for socket in dead:
                    self._connections[user_id].discard(socket)

    async def broadcast(self, user_ids: list[int] | None, message: dict[str, Any]) -> None:
        targets = user_ids if user_ids is not None else self.online_users()
        for uid in targets:
            await self.send(uid, message)

    def latest_seq(self) -> int:
        return self._seq

    def poll(self, user_id: int, since: int | None) -> tuple[list[dict[str, Any]], int]:
        """Return this user's events newer than ``since``, plus the current sequence.

        ``since=None`` acts as a cursor handshake: no events are replayed and the
        caller receives the current sequence number to poll from next time.
        """
        if since is None:
            return [], self._seq
        buf = self._events.get(user_id) or ()
        events = [e for e in buf if int(e.get("seq", 0)) > since]
        return events, self._seq


manager = ConnectionManager()


def envelope(kind: str, event: str, payload: dict[str, Any] | None = None, **extra: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "kind": kind,
        "event": event,
        "ts": datetime.now(timezone.utc).isoformat(),
        "payload": payload or {},
    }
    data.update(extra)
    return data


async def emit(user_id: int, kind: str, event: str, payload: dict[str, Any] | None = None, **extra: Any) -> None:
    await manager.send(user_id, envelope(kind, event, payload, **extra))
