"""Effective provider credentials for a user.

Environment keys are deployment defaults. Per-user BYOK keys saved in Settings are
stored encrypted and override the defaults. A disabled credential blocks both the
user key and the environment default for that provider so that "disable" is real.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from .models import User
from .security import decrypt_secret


@dataclass
class ProviderContext:
    keys: dict[str, str] = field(default_factory=dict)
    disabled: set[str] = field(default_factory=set)
    settings: dict[str, dict] = field(default_factory=dict)
    user_id: int | None = None


def build_provider_context(db: Session, user: User | None) -> ProviderContext:
    ctx = ProviderContext(user_id=user.id if user else None)
    if user is None:
        return ctx
    from .models import ProviderCredential

    creds = db.query(ProviderCredential).filter(ProviderCredential.user_id == user.id).all()
    for cred in creds:
        if cred.enabled:
            secret = decrypt_secret(cred.encrypted_key)
            if secret:
                ctx.keys[cred.provider] = secret
            ctx.settings[cred.provider] = dict(cred.settings or {})
        else:
            ctx.disabled.add(cred.provider)
    return ctx
