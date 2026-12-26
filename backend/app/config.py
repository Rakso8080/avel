"""Application settings loaded from the environment."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(BACKEND_DIR / ".env"), extra="ignore", case_sensitive=False)

    app_name: str = "Avel Trading Pannel API"
    env: str = "development"
    secret_key: str = "avel-dev-secret-change-me-in-production-0001"
    # Shared secret-key gate in front of the sign-in form. Set ACCESS_KEY in
    # backend/.env or the environment. Empty disables the gate.
    access_key: str = ""

    database_url: str = f"sqlite:///{DATA_DIR / 'avel.db'}"
    redis_url: str | None = None

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,tauri://localhost,http://tauri.localhost"
    allow_demo_data: bool = True
    # Free keyless public sources (Yahoo Finance, Frankfurter/ECB, US Treasury,
    # FRED) for indices, commodities, FX, US yields and macro readings. When off,
    # those instruments fall back to labelled demo data.
    free_data_sources: bool = True

    finnhub_api_key: str | None = None
    fmp_api_key: str | None = None
    twelve_data_api_key: str | None = None
    coingecko_api_key: str | None = None
    coingecko_base_url: str = "https://api.coingecko.com/api/v3"

    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openai_model: str = "gpt-4o-mini"
    anthropic_model: str = "claude-3-5-haiku-latest"

    alpaca_paper: bool = True

    # Public read-only RPC endpoints used for tracked wallet balances (no keys are sent).
    solana_rpc_url: str = "https://api.mainnet-beta.solana.com"
    evm_rpc_urls: str = (
        "ethereum=https://eth.llamarpc.com,base=https://mainnet.base.org,"
        "arbitrum=https://arb1.arbitrum.io/rpc,optimism=https://mainnet.optimism.io,"
        "polygon=https://polygon-rpc.com"
    )

    # Web Push (phone notifications for the installed app). When the VAPID keys
    # are empty, one P-256 key pair is generated on first use and kept in the
    # database. VAPID_PRIVATE_KEY is the base64url DER (PKCS#8) form.
    web_push_enabled: bool = True
    vapid_subject: str = "mailto:alerts@avel.local"
    vapid_public_key: str | None = None
    vapid_private_key: str | None = None
    web_push_ttl_seconds: int = 3600

    # Operational knobs
    quote_cache_seconds: int = 40
    candle_cache_seconds: int = 900
    background_worker_seconds: int = 25

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def evm_rpc_map(self) -> dict[str, str]:
        out: dict[str, str] = {}
        for part in self.evm_rpc_urls.split(","):
            if "=" in part:
                chain, url = part.split("=", 1)
                if chain.strip() and url.strip():
                    out[chain.strip().lower()] = url.strip()
        return out


@lru_cache
def get_settings() -> Settings:
    return Settings()
