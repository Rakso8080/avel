"""Provider-independent LLM access with usage and cost tracking.

The multi-agent research pipeline produces structured, deterministic findings
itself. A configured LLM (OpenAI or Anthropic, BYOK or environment key) is used
only to write interpretive synthesis over those findings. When no provider is
configured, or a call fails, a rule-based synthesis is used and labelled as such.
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from ..config import get_settings
from ..models import AIUsage
from ..provider_context import ProviderContext

AI_PROVIDER_META: dict[str, dict[str, Any]] = {
    "openai": {
        "label": "OpenAI",
        "default_model": "gpt-4o-mini",
        "models": ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
        "docs_url": "https://platform.openai.com/docs",
        "env_attr": "openai_api_key",
        "model_attr": "openai_model",
    },
    "anthropic": {
        "label": "Anthropic",
        "default_model": "claude-3-5-haiku-latest",
        "models": ["claude-3-5-haiku-latest", "claude-3-5-sonnet-latest", "claude-sonnet-4-20250514"],
        "docs_url": "https://docs.anthropic.com",
        "env_attr": "anthropic_api_key",
        "model_attr": "anthropic_model",
    },
}

# Approximate public list prices in USD per 1M tokens (input, output). Used only
# for budget estimates in the usage dashboard; actual billing comes from the provider.
PRICING: dict[str, tuple[float, float]] = {
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-4o": (2.50, 10.00),
    "gpt-4.1-mini": (0.40, 1.60),
    "o4-mini": (1.10, 4.40),
    "claude-3-5-haiku-latest": (0.80, 4.00),
    "claude-3-5-sonnet-latest": (3.00, 15.00),
    "claude-sonnet-4-20250514": (3.00, 15.00),
}
DEFAULT_PRICE = (1.00, 3.00)


def estimate_cost(model: str, tokens_in: int, tokens_out: int) -> float:
    price_in, price_out = PRICING.get(model, DEFAULT_PRICE)
    return round(tokens_in / 1_000_000 * price_in + tokens_out / 1_000_000 * price_out, 6)


def resolve_llm(ctx: ProviderContext | None) -> dict[str, Any] | None:
    settings = get_settings()
    order = ["openai", "anthropic"]
    if ctx is not None:
        preferred = (ctx.settings.get("ai") or {}).get("preferred_provider")
        if preferred in order:
            order = [preferred] + [p for p in order if p != preferred]
    for name in order:
        if ctx is not None and name in ctx.disabled:
            continue
        meta = AI_PROVIDER_META[name]
        key = None
        if ctx is not None and ctx.keys.get(name):
            key = ctx.keys[name]
        if not key:
            key = getattr(settings, meta["env_attr"], None)
        if not key:
            continue
        model = None
        if ctx is not None:
            model = (ctx.settings.get(name) or {}).get("model")
        model = model or getattr(settings, meta["model_attr"], None) or meta["default_model"]
        return {"provider": name, "model": model, "key": key}
    return None


def monthly_spend(db: Any, user_id: int, provider: str) -> float:
    now = datetime.now(timezone.utc)
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = (
        db.query(AIUsage)
        .filter(AIUsage.user_id == user_id, AIUsage.provider == provider, AIUsage.created_at >= start)
        .all()
    )
    return round(sum(float(r.cost_usd or 0) for r in rows), 6)


def usage_summary(db: Any, user_id: int) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = db.query(AIUsage).filter(AIUsage.user_id == user_id, AIUsage.created_at >= start).all()
    by_provider: dict[str, dict[str, float]] = {}
    for r in rows:
        bucket = by_provider.setdefault(r.provider, {"tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0, "calls": 0})
        bucket["tokens_in"] += int(r.tokens_in or 0)
        bucket["tokens_out"] += int(r.tokens_out or 0)
        bucket["cost_usd"] = round(bucket["cost_usd"] + float(r.cost_usd or 0), 6)
        bucket["calls"] += 1
    return {
        "period_start": start.isoformat(),
        "tokens_in": sum(int(r.tokens_in or 0) for r in rows),
        "tokens_out": sum(int(r.tokens_out or 0) for r in rows),
        "cost_usd": round(sum(float(r.cost_usd or 0) for r in rows), 6),
        "calls": len(rows),
        "by_provider": by_provider,
        "note": "Estimated cost from public list prices. Actual billing is determined by your provider.",
    }


def _extract_json(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            return parsed if isinstance(parsed, dict) else None
        except ValueError:
            return None
    return None


async def llm_json(
    db: Any,
    user_id: int,
    ctx: ProviderContext | None,
    system: str,
    prompt: str,
    purpose: str = "research",
    max_tokens: int = 1600,
) -> dict[str, Any]:
    """Call the configured LLM and return parsed JSON. Never raises."""
    resolved = resolve_llm(ctx)
    if resolved is None:
        return {"ok": False, "configured": False, "error": "No AI provider is configured", "engine": None}
    provider, model, key = resolved["provider"], resolved["model"], resolved["key"]

    # Monthly spend limits are enforced server-side before any paid call.
    if ctx is not None:
        limit = (ctx.settings.get(provider) or {}).get("monthly_limit_usd")
        if limit is not None:
            try:
                limit_val = float(limit)
            except (TypeError, ValueError):
                limit_val = 0.0
            if limit_val > 0 and monthly_spend(db, user_id, provider) >= limit_val:
                return {
                    "ok": False, "configured": True, "provider": provider, "model": model,
                    "error": f"Monthly AI usage limit reached for {AI_PROVIDER_META[provider]['label']} (${limit_val:.2f}). Raise the limit in Settings or switch provider.",
                    "engine": None,
                }

    tokens_in = tokens_out = 0
    content: str | None = None
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(50.0, connect=8.0)) as client:
            if provider == "openai":
                resp = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "temperature": 0.2,
                        "max_tokens": max_tokens,
                        "response_format": {"type": "json_object"},
                        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
                    },
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": provider, "model": model, "error": f"OpenAI returned HTTP {resp.status_code}", "engine": None}
                data = resp.json()
                content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content")
                usage = data.get("usage") or {}
                tokens_in = int(usage.get("prompt_tokens") or 0)
                tokens_out = int(usage.get("completion_tokens") or 0)
            else:
                resp = await client.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={"x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"},
                    json={"model": model, "max_tokens": max_tokens, "temperature": 0.2, "system": system, "messages": [{"role": "user", "content": prompt}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": provider, "model": model, "error": f"Anthropic returned HTTP {resp.status_code}", "engine": None}
                data = resp.json()
                content = "".join(block.get("text", "") for block in (data.get("content") or []) if isinstance(block, dict) and block.get("type") == "text")
                usage = data.get("usage") or {}
                tokens_in = int(usage.get("input_tokens") or 0)
                tokens_out = int(usage.get("output_tokens") or 0)
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "model": model, "error": f"{exc.__class__.__name__}: {str(exc)[:160]}", "engine": None}

    parsed = _extract_json(content or "")
    cost = estimate_cost(model, tokens_in, tokens_out)
    try:
        db.add(AIUsage(user_id=user_id, provider=provider, model=model, purpose=purpose, tokens_in=tokens_in, tokens_out=tokens_out, cost_usd=cost))
        db.commit()
    except Exception:
        db.rollback()
    if parsed is None:
        return {"ok": False, "configured": True, "provider": provider, "model": model, "error": "The model response was not valid JSON", "engine": f"{provider}:{model}", "usage": {"tokens_in": tokens_in, "tokens_out": tokens_out, "cost_usd": cost}}
    return {
        "ok": True, "configured": True, "provider": provider, "model": model,
        "data": parsed, "engine": f"{provider}:{model}",
        "usage": {"tokens_in": tokens_in, "tokens_out": tokens_out, "cost_usd": cost},
    }


async def test_ai_provider(name: str, key: str | None) -> dict[str, Any]:
    if name not in AI_PROVIDER_META:
        return {"ok": False, "message": "Unknown AI provider"}
    if not key:
        return {"ok": False, "message": "API key required"}
    t0 = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            if name == "openai":
                resp = await client.get("https://api.openai.com/v1/models", headers={"Authorization": f"Bearer {key}"})
            else:
                resp = await client.get("https://api.anthropic.com/v1/models", headers={"x-api-key": key, "anthropic-version": "2023-06-01"})
        latency = round((time.perf_counter() - t0) * 1000, 1)
        if resp.status_code in (401, 403):
            return {"ok": False, "message": f"Credentials rejected (HTTP {resp.status_code})"}
        if resp.status_code >= 400:
            return {"ok": False, "message": f"Provider returned HTTP {resp.status_code}"}
        return {"ok": True, "message": "Connection successful", "latency_ms": latency}
    except Exception as exc:
        return {"ok": False, "message": f"{exc.__class__.__name__}: {str(exc)[:160]}"}
