"""CoinGecko public API adapter (crypto spot, OHLC and global data)."""
from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from .base import ProviderError


class CoinGeckoProvider:
    name = "coingecko"
    label = "CoinGecko"
    realtime = False  # public API data can be delayed; never label it live
    delayed = True
    requires_key = False
    docs_url = "https://www.coingecko.com/en/api/documentation"

    def __init__(self, http: httpx.AsyncClient, base_url: str, api_key: str | None = None):
        self.http = http
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self._lock = asyncio.Lock()
        self._last_call = 0.0
        self.min_interval = 2.5  # stay inside the public rate limit
        self._cooldown_until = 0.0

    def _headers(self, key: str | None = None) -> dict[str, str]:
        secret = key if key is not None else self.api_key
        headers = {"Accept": "application/json"}
        if secret:
            headers["x-cg-demo-api-key"] = secret
        return headers

    async def _get(self, path: str, params: dict[str, Any] | None = None, key: str | None = None) -> Any:
        if time.monotonic() < self._cooldown_until:
            raise ProviderError("CoinGecko rate limit cooldown active; using fallback data", "coingecko", 429)
        async with self._lock:
            wait = self.min_interval - (time.monotonic() - self._last_call)
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_call = time.monotonic()
        try:
            resp = await self.http.get(f"{self.base_url}{path}", params=params or {}, headers=self._headers(key), timeout=12.0)
        except httpx.HTTPError as exc:
            raise ProviderError(f"CoinGecko network error: {exc.__class__.__name__}", "coingecko") from exc
        if resp.status_code == 429:
            self._cooldown_until = time.monotonic() + 45.0
            raise ProviderError("CoinGecko rate limit reached (HTTP 429)", "coingecko", 429)
        if resp.status_code >= 400:
            raise ProviderError(f"CoinGecko returned HTTP {resp.status_code}", "coingecko", resp.status_code)
        try:
            return resp.json()
        except ValueError as exc:
            raise ProviderError("CoinGecko returned an invalid response", "coingecko") from exc

    async def markets(self, ids: list[str], key: str | None = None) -> list[dict]:
        data = await self._get(
            "/coins/markets",
            {
                "vs_currency": "usd",
                "ids": ",".join(ids),
                "order": "market_cap_desc",
                "sparkline": "true",
                "price_change_percentage": "24h,7d,30d",
            },
            key,
        )
        if not isinstance(data, list):
            raise ProviderError("CoinGecko markets response was not a list", "coingecko")
        return data

    async def global_data(self, key: str | None = None) -> dict:
        data = await self._get("/global", key=key)
        if not isinstance(data, dict) or "data" not in data:
            raise ProviderError("CoinGecko global response was malformed", "coingecko")
        return data["data"]

    async def ohlc(self, cg_id: str, days: int, key: str | None = None) -> list[list[float]]:
        data = await self._get(f"/coins/{cg_id}/ohlc", {"vs_currency": "usd", "days": days}, key)
        if not isinstance(data, list):
            raise ProviderError("CoinGecko OHLC response was not a list", "coingecko")
        return data

    async def market_chart(self, cg_id: str, days: int, key: str | None = None, interval: str | None = "daily") -> dict:
        params: dict[str, Any] = {"vs_currency": "usd", "days": days}
        if interval:
            params["interval"] = interval
        data = await self._get(f"/coins/{cg_id}/market_chart", params, key)
        if not isinstance(data, dict) or "prices" not in data:
            raise ProviderError("CoinGecko market chart response was malformed", "coingecko")
        return data

    async def ping(self, key: str | None = None) -> bool:
        await self._get("/ping", key=key)
        return True
