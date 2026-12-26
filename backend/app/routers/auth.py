"""Authentication, profile, preferences and account deletion."""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import re
import time
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import get_settings
from ..deps import CurrentUser, DbSession, audit
from ..models import User, UserWallpaper
from ..seed import default_preferences, ensure_demo_user, provision_user
from ..security import create_access_token, hash_password, public_user, verify_password

router = APIRouter(prefix="/api", tags=["auth"])

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_attempts: dict[str, list[float]] = {}

ACCESS_COOKIE = "avel_gate"
ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 30  # 30 days


def _access_token() -> str:
    """Signed cookie value derived from the server secret and the access key."""
    settings = get_settings()
    message = f"avel-access-v1|{settings.access_key}".encode("utf-8")
    return hmac.new(settings.secret_key.encode("utf-8"), message, hashlib.sha256).hexdigest()


def _gate_unlocked(request: Request) -> bool:
    settings = get_settings()
    if not settings.access_key:
        return True
    cookie = request.cookies.get(ACCESS_COOKIE) or ""
    return bool(cookie) and hmac.compare_digest(cookie, _access_token())


def require_access(request: Request) -> None:
    """Reject login, demo and register calls until the secret key is entered."""
    if not _gate_unlocked(request):
        raise HTTPException(status_code=403, detail="Enter the secret key before you sign in.")


class AccessKeyRequest(BaseModel):
    key: str


@router.get("/access/status")
def access_status(request: Request) -> dict[str, Any]:
    return {"required": bool(get_settings().access_key), "unlocked": _gate_unlocked(request)}


@router.post("/access/verify")
def access_verify(payload: AccessKeyRequest, request: Request, response: Response) -> dict[str, Any]:
    _rate_limit("access", request, limit=20)
    settings = get_settings()
    if not settings.access_key:
        return {"ok": True, "required": False}
    supplied = (payload.key or "").strip()
    if not hmac.compare_digest(supplied.encode("utf-8"), settings.access_key.encode("utf-8")):
        raise HTTPException(status_code=401, detail="That secret key is not correct.")
    response.set_cookie(
        ACCESS_COOKIE,
        _access_token(),
        max_age=ACCESS_COOKIE_MAX_AGE,
        httponly=True,
        samesite="lax",
        path="/",
        secure=request.url.scheme == "https",
    )
    return {"ok": True, "required": True}


def _rate_limit(scope: str, request: Request, limit: int = 30, window: int = 300) -> None:
    host = (request.client.host if request.client else "unknown") or "unknown"
    key = f"{scope}:{host}"
    now = time.monotonic()
    recent = [t for t in _attempts.get(key, []) if now - t < window]
    if len(recent) >= limit:
        raise HTTPException(status_code=429, detail="Too many attempts. Please wait a few minutes and try again.")
    recent.append(now)
    _attempts[key] = recent


def _deep_merge(base: dict[str, Any], update: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for key, value in update.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = value
    return out


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    timezone: str = "UTC"


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdate(BaseModel):
    name: str | None = None
    timezone: str | None = None


class DeleteAccountRequest(BaseModel):
    confirm: str = ""


@router.post("/auth/register", status_code=201)
def register(payload: RegisterRequest, request: Request, db: DbSession, _gate: None = Depends(require_access)) -> dict[str, Any]:
    _rate_limit("register", request, limit=15)
    name = payload.name.strip()
    email = payload.email.strip().lower()
    if not name or len(name) > 80:
        raise HTTPException(status_code=400, detail="Please enter your name (up to 80 characters).")
    if not EMAIL_RE.match(email) or len(email) > 255:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    try:
        ZoneInfo(payload.timezone or "UTC")
    except Exception:
        raise HTTPException(status_code=400, detail="Unknown timezone.")
    prefs = default_preferences()
    user = User(email=email, name=name, password_hash=hash_password(payload.password), timezone=payload.timezone or "UTC", preferences=prefs)
    db.add(user)
    db.flush()
    provision_user(db, user, full=False)
    audit(db, user.id, "auth.register", {"email": email})
    return {"token": create_access_token(user.id), "user": public_user(user), "preferences": user.preferences}


@router.post("/auth/login")
def login(payload: LoginRequest, request: Request, db: DbSession, _gate: None = Depends(require_access)) -> dict[str, Any]:
    _rate_limit("login", request, limit=25)
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    audit(db, user.id, "auth.login", {"email": email})
    return {"token": create_access_token(user.id), "user": public_user(user), "preferences": user.preferences or {}}


@router.post("/auth/demo")
def demo_login(request: Request, db: DbSession, _gate: None = Depends(require_access)) -> dict[str, Any]:
    _rate_limit("demo", request, limit=60)
    user = ensure_demo_user(db)
    return {"token": create_access_token(user.id), "user": public_user(user), "preferences": user.preferences or {}, "demo": True}


@router.get("/auth/me")
def me(user: CurrentUser) -> dict[str, Any]:
    return {"user": public_user(user), "preferences": user.preferences or {}}


@router.patch("/users/me")
def update_me(payload: ProfileUpdate, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if payload.name is not None:
        name = payload.name.strip()
        if not name or len(name) > 80:
            raise HTTPException(status_code=400, detail="Name must be 1–80 characters.")
        user.name = name
    if payload.timezone is not None:
        try:
            ZoneInfo(payload.timezone)
        except Exception:
            raise HTTPException(status_code=400, detail="Unknown timezone.")
        user.timezone = payload.timezone
    db.commit()
    db.refresh(user)
    return {"user": public_user(user), "preferences": user.preferences or {}}


@router.put("/users/me/preferences")
def update_preferences(payload: dict[str, Any], user: CurrentUser, db: DbSession) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Preferences must be an object.")
    if len(json.dumps(payload)) > 250_000:
        raise HTTPException(status_code=400, detail="Preferences payload is too large.")
    merged = _deep_merge(dict(user.preferences or {}), payload)
    user.preferences = merged
    db.commit()
    db.refresh(user)
    return {"preferences": user.preferences or {}}


WALLPAPER_MAGIC = {
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/webp": (b"RIFF",),
}
WALLPAPER_DATA_URL = re.compile(r"^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$")
MAX_WALLPAPER_BYTES = 4_000_000


class WallpaperPayload(BaseModel):
    image: str
    width: int | None = None
    height: int | None = None


def _wallpaper_response(row: UserWallpaper | None) -> dict[str, Any]:
    if row is None:
        return {"wallpaper": None}
    encoded = base64.b64encode(row.data).decode("ascii")
    return {
        "wallpaper": {
            "image": f"data:{row.mime};base64,{encoded}",
            "mime": row.mime,
            "width": row.width,
            "height": row.height,
            "bytes": row.byte_size,
            "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        }
    }


@router.get("/users/me/wallpaper")
def get_wallpaper(user: CurrentUser, db: DbSession) -> dict[str, Any]:
    row = db.query(UserWallpaper).filter(UserWallpaper.user_id == user.id).first()
    return _wallpaper_response(row)


@router.put("/users/me/wallpaper")
def put_wallpaper(payload: WallpaperPayload, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    match = WALLPAPER_DATA_URL.match(payload.image or "")
    if not match:
        raise HTTPException(status_code=400, detail="Upload a JPG, PNG or WebP image.")
    mime, encoded = match.group(1), match.group(2)
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="The image data is not valid base64.")
    if not raw:
        raise HTTPException(status_code=400, detail="The image is empty.")
    if len(raw) > MAX_WALLPAPER_BYTES:
        raise HTTPException(status_code=413, detail="The image is too large. Use an image under 4 MB.")
    if mime == "image/webp":
        if not (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"):
            raise HTTPException(status_code=400, detail="The file is not a valid WebP image.")
    elif not raw.startswith(WALLPAPER_MAGIC[mime][0]):
        raise HTTPException(status_code=400, detail="The file content does not match its image type.")
    row = db.query(UserWallpaper).filter(UserWallpaper.user_id == user.id).first()
    if row is None:
        row = UserWallpaper(user_id=user.id)
        db.add(row)
    row.mime = mime
    row.data = raw
    row.byte_size = len(raw)
    row.width = int(payload.width or 0) if (payload.width or 0) >= 0 else 0
    row.height = int(payload.height or 0) if (payload.height or 0) >= 0 else 0
    db.commit()
    db.refresh(row)
    audit(db, user.id, "environment.wallpaper", {"mime": mime, "bytes": len(raw)})
    result = _wallpaper_response(row)
    result["wallpaper"]["image"] = ""  # do not echo the full image back
    return result


@router.delete("/users/me/wallpaper", status_code=204)
def delete_wallpaper(user: CurrentUser, db: DbSession) -> Response:
    db.query(UserWallpaper).filter(UserWallpaper.user_id == user.id).delete()
    db.commit()
    return Response(status_code=204)


@router.delete("/users/me", status_code=204)
def delete_account(payload: DeleteAccountRequest, user: CurrentUser, db: DbSession) -> Response:
    if payload.confirm.strip().upper() != "DELETE":
        raise HTTPException(status_code=400, detail="Type DELETE to confirm permanent deletion of your account and data.")
    if user.email == "demo@avel.local":
        raise HTTPException(status_code=400, detail="The shared demo workspace cannot be deleted. Register your own account to manage personal data.")
    db.query(UserWallpaper).filter(UserWallpaper.user_id == user.id).delete()
    db.delete(user)
    db.commit()
    return Response(status_code=204)
