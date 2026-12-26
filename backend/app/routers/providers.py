"""Provider and API key management (BYOK), health, usage and audit trail."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..ai.providers import AI_PROVIDER_META, test_ai_provider, usage_summary
from ..config import get_settings
from ..deps import CurrentUser, DbSession, audit
from ..marketdata.service import get_market_service
from ..models import AuditLog, ProviderCredential, User
from ..provider_context import ProviderContext, build_provider_context
from ..security import decrypt_secret, encrypt_secret, secret_hint

router = APIRouter(prefix="/api", tags=["providers"])

MARKET_PROVIDERS = ["coingecko", "yahoo", "frankfurter", "us_treasury", "fred", "finnhub", "fmp", "twelvedata"]
ALL_PROVIDERS = MARKET_PROVIDERS + list(AI_PROVIDER_META.keys())
# Free keyless public sources. They never take an API key.
FREE_PUBLIC_PROVIDERS = {"yahoo", "frankfurter", "us_treasury", "fred"}

PROVIDER_INFO = {
    "coingecko": {"label": "CoinGecko", "kind": "market_data", "requires_key": False, "docs_url": "https://www.coingecko.com/en/api/documentation", "capabilities": "Crypto spot quotes, OHLC, market capitalisation, dominance"},
    "yahoo": {"label": "Yahoo Finance", "kind": "market_data", "requires_key": False, "docs_url": "https://finance.yahoo.com/", "capabilities": "Free public endpoint: index and commodity quotes and price history; FX fallback and intraday. Delayed."},
    "frankfurter": {"label": "Frankfurter (ECB)", "kind": "market_data", "requires_key": False, "docs_url": "https://frankfurter.dev/", "capabilities": "Free public endpoint: ECB daily reference FX rates and history."},
    "us_treasury": {"label": "US Treasury", "kind": "market_data", "requires_key": False, "docs_url": "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve", "capabilities": "Free public endpoint: US Treasury daily par yield curve (2Y, 10Y, 30Y)."},
    "fred": {"label": "FRED (St. Louis Fed)", "kind": "market_data", "requires_key": False, "docs_url": "https://fred.stlouisfed.org/", "capabilities": "Free public endpoint: US and euro area inflation, policy rate, unemployment, GDP and payrolls."},
    "finnhub": {"label": "Finnhub", "kind": "market_data", "requires_key": True, "docs_url": "https://finnhub.io/docs/api", "capabilities": "US equity quotes, candles, company news"},
    "fmp": {"label": "Financial Modeling Prep", "kind": "market_data", "requires_key": True, "docs_url": "https://site.financialmodelingprep.com/developer/docs", "capabilities": "Quotes, historical prices, economic calendar"},
    "twelvedata": {"label": "Twelve Data", "kind": "market_data", "requires_key": True, "docs_url": "https://twelvedata.com/docs", "capabilities": "Quotes and time series across asset classes"},
}


class ProviderKeyIn(BaseModel):
    api_key: str
    settings: dict[str, Any] | None = None


class ProviderSettingsIn(BaseModel):
    enabled: bool | None = None
    model: str | None = None
    monthly_limit_usd: float | None = None


class ProviderTestIn(BaseModel):
    api_key: str | None = None


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None and hasattr(value, "isoformat") else (str(value) if value is not None else None)


def _credential(db: Session, user: User, provider: str) -> ProviderCredential | None:
    return db.query(ProviderCredential).filter(ProviderCredential.user_id == user.id, ProviderCredential.provider == provider).first()


def _dry_ctx(db: Session, user: User) -> ProviderContext:
    """Context for showing which provider a stored setting applies to (includes disabled)."""
    return build_provider_context(db, user)


def _clear_cache(provider: str) -> None:
    service = get_market_service()
    if provider == "coingecko":
        service.cache.delete_prefix("cg:")
        service.cache.delete_prefix("candles:coingecko:")
    else:
        service.cache.delete_prefix(f"quote:{provider}:")
        service.cache.delete_prefix(f"candles:{provider}")
    if provider in FREE_PUBLIC_PROVIDERS:
        service.cache.delete_prefix("free:")
    service.cache.delete_prefix("demoquote:")


def _env_key(name: str) -> str | None:
    settings = get_settings()
    attr = {"coingecko": "coingecko_api_key", "finnhub": "finnhub_api_key", "fmp": "fmp_api_key", "twelvedata": "twelve_data_api_key", "openai": "openai_api_key", "anthropic": "anthropic_api_key"}.get(name)
    return getattr(settings, attr, None) if attr else None


def _provider_rows(db: Session, user: User, ctx: ProviderContext) -> dict[str, list[dict[str, Any]]]:
    settings = get_settings()
    service = get_market_service()
    health = {h["provider"]: h for h in service.health_report(ctx)}
    market_rows: list[dict[str, Any]] = []
    ai_rows: list[dict[str, Any]] = []
    for name in MARKET_PROVIDERS:
        cred = _credential(db, user, name)
        h = dict(health.get(name, {}))
        info = PROVIDER_INFO[name]
        disabled = name in ctx.disabled
        env = _env_key(name)
        source = "user" if cred and cred.enabled else ("disabled" if disabled else ("environment" if env else ("public" if not info["requires_key"] and not cred else None)))
        h.update({
            "kind": "market_data", "key_hint": cred.key_hint if cred else "", "source": source,
            "enabled": not disabled, "capabilities": info["capabilities"], "docs_url": info["docs_url"],
            "accepts_key": bool(info["requires_key"] or name == "coingecko"),
            "last_tested_at": _iso(cred.last_tested_at) if cred else None, "last_test_ok": cred.last_test_ok if cred else None,
            "last_test_message": cred.last_test_message or "" if cred else "", "priority": 0 if name == "coingecko" else (2 if not info["requires_key"] else 1),
        })
        market_rows.append(h)
    for name, meta in AI_PROVIDER_META.items():
        cred = _credential(db, user, name)
        disabled = name in ctx.disabled
        key = None if disabled else (ctx.keys.get(name) or getattr(settings, meta["env_attr"], None))
        st = ctx.settings.get(name) or {}
        ai_rows.append({
            "provider": name, "kind": "ai", "label": meta["label"], "configured": bool(key), "disabled": disabled,
            "requires_key": True, "docs_url": meta["docs_url"], "capabilities": "Model-written research synthesis and interpretations",
            "status": "disabled" if disabled else ("configured" if key else "not_configured"),
            "key_hint": cred.key_hint if cred else "", "source": "user" if cred and cred.enabled else ("environment" if key else None),
            "models": meta["models"], "model": st.get("model") or getattr(settings, meta["model_attr"]) or meta["default_model"],
            "monthly_limit_usd": st.get("monthly_limit_usd"),
            "last_tested_at": _iso(cred.last_tested_at) if cred else None, "last_test_ok": cred.last_test_ok if cred else None,
            "last_test_message": cred.last_test_message or "" if cred else "", "last_ok": None, "last_error": None,
            "last_latency_ms": None, "last_checked": _iso(cred.last_tested_at) if cred else None,
        })
    return {"market_data": market_rows, "ai": ai_rows}


@router.get("/providers")
def list_providers(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    ctx = _dry_ctx(db, user)
    rows = _provider_rows(db, user, ctx)
    settings = get_settings()
    return {
        **rows,
        "usage": usage_summary(db, user.id),
        "demo_policy": {
            "allow_demo_data": settings.allow_demo_data,
            "note": "When a live provider is missing or fails, the platform falls back to deterministic demo data ONLY if this policy is on. Every demo quote and candle is labelled Demo / is_demo=true with the fallback reason. No paid provider is ever called without a configured key.",
        },
        "security_notes": [
            "Keys are encrypted at rest with a key derived from the server SECRET_KEY and are never returned to the browser.",
            "Provider calls happen server-side only. Keys are never placed in URLs, logs or front-end code.",
            "Disabling a provider blocks both user keys and environment defaults for that provider.",
            "Fallback behaviour is shown on every quote via source, freshness and fallback_reason.",
        ],
    }


@router.put("/providers/{provider}/key")
def save_key(provider: str, payload: ProviderKeyIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if provider not in ALL_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    if provider in FREE_PUBLIC_PROVIDERS:
        raise HTTPException(status_code=400, detail=f"{PROVIDER_INFO[provider]['label']} is a free public source. It does not use an API key.")
    key = payload.api_key.strip()
    if len(key) < 8 or len(key) > 512:
        raise HTTPException(status_code=400, detail="API key must be between 8 and 512 characters.")
    cred = _credential(db, user, provider)
    if cred is None:
        cred = ProviderCredential(user_id=user.id, provider=provider, encrypted_key=encrypt_secret(key), key_hint=secret_hint(key), settings={})
        db.add(cred)
    else:
        cred.encrypted_key = encrypt_secret(key)
        cred.key_hint = secret_hint(key)
    cred.enabled = True
    if payload.settings:
        cleaned = {}
        if isinstance(payload.settings.get("model"), str) and payload.settings["model"].strip():
            cleaned["model"] = payload.settings["model"].strip()[:80]
        if payload.settings.get("monthly_limit_usd") is not None:
            try:
                limit = float(payload.settings["monthly_limit_usd"])
                if 0 <= limit <= 100_000:
                    cleaned["monthly_limit_usd"] = limit
            except (TypeError, ValueError):
                pass
        cred.settings = {**(cred.settings or {}), **cleaned}
    db.commit()
    audit(db, user.id, "provider.key.saved", {"provider": provider})
    _clear_cache(provider)
    ctx = build_provider_context(db, user)
    return {"ok": True, "provider": provider, "key_hint": cred.key_hint, **_provider_rows(db, user, ctx)}


@router.put("/providers/{provider}/settings")
def save_settings(provider: str, payload: ProviderSettingsIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if provider not in ALL_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    cred = _credential(db, user, provider)
    if cred is None:
        raise HTTPException(status_code=400, detail="Save an API key for this provider first.")
    settings = dict(cred.settings or {})
    if payload.enabled is not None:
        cred.enabled = bool(payload.enabled)
    if payload.model is not None:
        model = payload.model.strip()
        if not model or len(model) > 80:
            raise HTTPException(status_code=400, detail="Model name must be 1–80 characters.")
        settings["model"] = model
    if payload.monthly_limit_usd is not None:
        if payload.monthly_limit_usd < 0 or payload.monthly_limit_usd > 100_000:
            raise HTTPException(status_code=400, detail="Monthly limit must be between 0 and 100,000 USD.")
        settings["monthly_limit_usd"] = float(payload.monthly_limit_usd)
    cred.settings = settings
    db.commit()
    audit(db, user.id, "provider.settings.updated", {"provider": provider, "enabled": cred.enabled})
    _clear_cache(provider)
    ctx = build_provider_context(db, user)
    return {"ok": True, "provider": provider, **_provider_rows(db, user, ctx)}


@router.delete("/providers/{provider}/key")
def delete_key(provider: str, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if provider not in ALL_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    cred = _credential(db, user, provider)
    if cred is not None:
        db.delete(cred)
        db.commit()
    audit(db, user.id, "provider.key.deleted", {"provider": provider})
    _clear_cache(provider)
    ctx = build_provider_context(db, user)
    return {"ok": True, "provider": provider, **_provider_rows(db, user, ctx)}


@router.post("/providers/{provider}/test")
async def test_provider(provider: str, payload: ProviderTestIn, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if provider not in ALL_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    ctx = build_provider_context(db, user)
    cred = _credential(db, user, provider)
    key = (payload.api_key or "").strip() or ctx.keys.get(provider) or _env_key(provider)
    if provider in MARKET_PROVIDERS:
        needs_key = bool(PROVIDER_INFO[provider]["requires_key"])
        if needs_key and not key:
            result = {"ok": False, "message": "API key required"}
        else:
            result = await get_market_service().test_provider(provider, key)
    else:
        result = await test_ai_provider(provider, key)
    if cred is not None:
        cred.last_tested_at = datetime.now(timezone.utc)
        cred.last_test_ok = bool(result.get("ok"))
        cred.last_test_message = str(result.get("message", ""))[:300]
        db.commit()
    audit(db, user.id, "provider.tested", {"provider": provider, "ok": bool(result.get("ok"))})
    return {"provider": provider, **result}


@router.get("/audit-logs")
def audit_logs(user: CurrentUser, db: DbSession, limit: int = 30) -> dict[str, Any]:
    rows = (
        db.query(AuditLog).filter(AuditLog.user_id == user.id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(max(1, min(limit, 100))).all()
    )
    return {
        "logs": [
            {"id": r.id, "action": r.action, "detail": r.detail or {}, "created_at": _iso(r.created_at)}
            for r in rows
        ]
    }
