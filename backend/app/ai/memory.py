"""Structured, persistent and source-stamped agent memory.

Memory stores prior findings, strategy research, task history and market
observations. Every row carries its source and timestamp. Rows are marked
``verified`` only when they come from source-stamped market data (not demo
fallbacks) or deterministic calculations. Unverified rows may be recalled as
prior work, but they are never presented as authoritative facts.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from ..models import AgentMemory

_STOP = {
    "the", "and", "for", "with", "what", "that", "this", "from", "have", "will", "about", "into", "your",
    "are", "was", "were", "has", "how", "why", "can", "you", "our", "its", "their", "then", "than",
    "find", "show", "give", "make", "please", "today", "market", "markets",
}


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]{3,}", (text or "").lower())
    return {w for w in words if w not in _STOP}


def memory_public(row: AgentMemory) -> dict[str, Any]:
    return {
        "id": row.id,
        "agent_id": row.agent_id,
        "kind": row.kind,
        "title": row.title,
        "content": row.content or {},
        "source": row.source,
        "source_ref": row.source_ref or "",
        "as_of": row.as_of.isoformat() if row.as_of else None,
        "verified": bool(row.verified),
        "importance": float(row.importance or 0.0),
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def remember(
    db: Session,
    user_id: int,
    agent_id: str,
    kind: str,
    title: str,
    content: dict[str, Any],
    *,
    source: str,
    source_ref: str = "",
    as_of: datetime | None = None,
    verified: bool = False,
    importance: float = 0.5,
    dedupe_title: bool = True,
    commit: bool = False,
) -> AgentMemory:
    """Store a memory row. Repeats with the same agent, kind and title update the row."""
    existing = None
    if dedupe_title:
        existing = (
            db.query(AgentMemory)
            .filter(AgentMemory.user_id == user_id, AgentMemory.agent_id == agent_id, AgentMemory.kind == kind, AgentMemory.title == title[:260])
            .order_by(AgentMemory.id.desc())
            .first()
        )
    now = datetime.now(timezone.utc)
    if existing is not None:
        existing.content = content
        existing.source = source[:200]
        existing.source_ref = source_ref[:220]
        existing.as_of = as_of
        existing.verified = bool(verified)
        existing.importance = max(0.0, min(1.0, float(importance)))
        existing.created_at = now
        row = existing
    else:
        row = AgentMemory(
            user_id=user_id, agent_id=agent_id, kind=kind, title=title[:260], content=content,
            source=source[:200], source_ref=source_ref[:220], as_of=as_of,
            verified=bool(verified), importance=max(0.0, min(1.0, float(importance))),
        )
        db.add(row)
    if commit:
        db.commit()
        db.refresh(row)
    else:
        db.flush()
    return row


def store_finding_memory(
    db: Session,
    user_id: int,
    output: dict[str, Any],
    query: str,
    run_key: str,
    symbols: list[str] | None = None,
) -> AgentMemory | None:
    """Persist one completed agent finding with its sourcing status."""
    agent_id = str(output.get("agent_id") or "")
    if not agent_id:
        return None
    facts = output.get("facts") or []
    demo = bool(output.get("used_demo_data"))
    verified = bool(facts) and not demo
    content = {
        "query": query[:400],
        "run_key": run_key,
        "headline": output.get("headline", ""),
        "stance": output.get("stance", "not_applicable"),
        "facts_count": len(facts),
        "calculations_count": len(output.get("calculations") or []),
        "top_facts": [{"label": f.get("label"), "value": f.get("value"), "source": f.get("source"), "is_demo": bool(f.get("is_demo"))} for f in facts[:4]],
        "risks": (output.get("risks") or [])[:3],
        "limitations": (output.get("limitations") or [])[:3],
        "symbols": symbols or [],
        "used_demo_data": demo,
        "category": "unverified_ai_interpretation" if demo or not facts else "sourced_observation",
    }
    source = "Source-stamped market data" if verified else ("Demo / illustrative data" if demo else "Agent interpretation without sourced facts")
    return remember(
        db, user_id, agent_id, "finding", f"{output.get('name', agent_id)}: {str(output.get('headline', ''))[:180]}",
        content, source=source, source_ref=f"run:{run_key}", as_of=datetime.now(timezone.utc),
        verified=verified, importance=0.55 if verified else 0.35,
    )


def retrieve_memory(
    db: Session,
    user_id: int,
    query: str = "",
    agent_ids: list[str] | None = None,
    limit: int = 8,
    kinds: list[str] | None = None,
) -> list[AgentMemory]:
    """Keyword + recency retrieval. Returns the most relevant rows for this user."""
    q = db.query(AgentMemory).filter(AgentMemory.user_id == user_id)
    if agent_ids:
        q = q.filter(AgentMemory.agent_id.in_(agent_ids))
    if kinds:
        q = q.filter(AgentMemory.kind.in_(kinds))
    rows = q.order_by(AgentMemory.created_at.desc(), AgentMemory.id.desc()).limit(160).all()
    if not rows:
        return []
    want = _tokens(query)
    now = datetime.now(timezone.utc)

    def score(row: AgentMemory) -> float:
        hay = " ".join(
            [
                row.title or "",
                str((row.content or {}).get("query") or ""),
                " ".join(str(s) for s in ((row.content or {}).get("symbols") or [])),
                str((row.content or {}).get("headline") or ""),
            ]
        )
        overlap = len(want & _tokens(hay)) if want else 0
        age_days = 0.0
        if row.created_at is not None:
            created = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=timezone.utc)
            age_days = max(0.0, (now - created).total_seconds() / 86400.0)
        recency = 1.0 / (1.0 + age_days / 14.0)
        return overlap * 2.2 + recency + float(row.importance or 0.0) + (0.4 if row.verified else 0.0)

    ranked = sorted(rows, key=score, reverse=True)
    return ranked[: max(1, min(40, limit))]


def memory_brief(rows: list[AgentMemory]) -> list[dict[str, Any]]:
    """Compact, clearly-labelled memory context for agents and reports."""
    out: list[dict[str, Any]] = []
    for row in rows:
        content = row.content or {}
        out.append({
            "id": row.id,
            "agent_id": row.agent_id,
            "kind": row.kind,
            "title": row.title,
            "headline": content.get("headline"),
            "symbols": content.get("symbols") or [],
            "source": row.source,
            "source_ref": row.source_ref or "",
            "as_of": row.as_of.isoformat() if row.as_of else None,
            "verified": bool(row.verified),
            "authority": "sourced_observation" if row.verified else "prior_work_not_a_fact",
            "category": content.get("category", "prior_work_not_a_fact"),
        })
    return out
