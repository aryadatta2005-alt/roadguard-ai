"""Firebase token verification and FastAPI authentication dependencies."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import logging
import os
from threading import Lock
from typing import Any, Dict, Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import firebase_admin
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials
from firebase_admin.exceptions import FirebaseError
from google.auth import exceptions as google_auth_exceptions
from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token

from app.core.config import Settings, get_settings

logger = logging.getLogger("roadguard.auth")
_bearer_scheme = HTTPBearer(auto_error=False)
_firebase_lock = Lock()
_firebase_apps: Dict[str, firebase_admin.App] = {}
_google_request_lock = Lock()
_google_request: Optional[google_auth_requests.Request] = None


@dataclass(frozen=True)
class AuthenticatedUser:
    """Verified caller identity derived exclusively from a Firebase ID token."""

    uid: str
    email: Optional[str] = None
    email_verified: bool = False
    name: Optional[str] = None


class FirebaseConfigurationError(RuntimeError):
    """Raised when Firebase authentication cannot be configured safely."""


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _forbidden(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=detail,
    )


def _get_google_request() -> google_auth_requests.Request:
    global _google_request
    with _google_request_lock:
        if _google_request is None:
            _google_request = google_auth_requests.Request()
        return _google_request


def _has_admin_credentials(settings: Settings) -> bool:
    adc_path = (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
    return bool(
        settings.firebase_credentials_json
        or settings.firebase_credentials_path is not None
        or adc_path
    )


def _get_firebase_app(settings: Settings) -> firebase_admin.App:
    """Lazily initialize and cache a named Firebase Admin App instance."""
    project_id = settings.firebase_project_id
    cred_json = settings.firebase_credentials_json
    cred_path = settings.firebase_credentials_path
    adc_path = (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()

    if not any([project_id, cred_json, cred_path, adc_path]):
        raise FirebaseConfigurationError(
            "Firebase authentication is not configured. Set FIREBASE_PROJECT_ID or Firebase credentials."
        )

    cache_seed = "|".join(
        [
            project_id or "",
            str(cred_path) if cred_path else "",
            hashlib.sha256(cred_json.encode("utf-8")).hexdigest() if cred_json else "",
            adc_path,
        ]
    )
    app_name = f"roadguard-auth-{hashlib.sha256(cache_seed.encode('utf-8')).hexdigest()[:16]}"

    with _firebase_lock:
        if app_name in _firebase_apps:
            return _firebase_apps[app_name]

        try:
            existing = firebase_admin.get_app(app_name)
            _firebase_apps[app_name] = existing
            return existing
        except ValueError:
            pass

        cred: Optional[credentials.Base] = None
        options: Dict[str, Any] = {}
        if project_id:
            options["projectId"] = project_id

        if cred_json:
            try:
                parsed = json.loads(cred_json)
                if not isinstance(parsed, dict):
                    raise ValueError("Credentials JSON must decode to an object.")
                cred = credentials.Certificate(parsed)
                if "project_id" in parsed and "projectId" not in options:
                    options["projectId"] = str(parsed["project_id"])
            except (ValueError, TypeError) as exc:
                logger.error("Invalid FIREBASE_CREDENTIALS_JSON configuration (%s).", type(exc).__name__)
                raise FirebaseConfigurationError(
                    "Invalid FIREBASE_CREDENTIALS_JSON configuration."
                ) from exc
        elif cred_path is not None:
            if not cred_path.is_file():
                logger.error("Configured Firebase credentials file was not found.")
                raise FirebaseConfigurationError(
                    "Configured Firebase credentials file was not found."
                )
            try:
                cred = credentials.Certificate(str(cred_path))
            except (ValueError, OSError) as exc:
                logger.error(
                    "Failed to load Firebase service account certificate (%s).",
                    type(exc).__name__,
                )
                raise FirebaseConfigurationError(
                    "Failed to load Firebase service account certificate."
                ) from exc
        elif adc_path:
            cred = credentials.ApplicationDefault()

        try:
            app = firebase_admin.initialize_app(
                credential=cred,
                options=options or None,
                name=app_name,
            )
        except (ValueError, FirebaseError) as exc:
            logger.error(
                "Failed to initialize Firebase Admin app (%s).",
                type(exc).__name__,
            )
            raise FirebaseConfigurationError(
                "Failed to initialize Firebase authentication service."
            ) from exc
        _firebase_apps[app_name] = app
        return app


def verify_firebase_id_token(token: str, settings: Settings) -> AuthenticatedUser:
    """Verify a Firebase ID token signature, issuer, audience, expiration, revocation, and UID."""
    if not token or not token.strip():
        raise _unauthorized("Missing authentication token.")

    cleaned_token = token.strip()
    decoded: Dict[str, Any]
    check_revoked = settings.effective_firebase_check_revoked

    if _has_admin_credentials(settings) or check_revoked:
        try:
            firebase_app = _get_firebase_app(settings)
        except FirebaseConfigurationError as exc:
            logger.error("Firebase configuration error during token verification (%s).", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Authentication service is temporarily unavailable."
                    if settings.is_production
                    else str(exc)
                ),
            ) from exc

        try:
            decoded = firebase_auth.verify_id_token(
                cleaned_token,
                app=firebase_app,
                check_revoked=check_revoked,
            )
        except firebase_auth.ExpiredIdTokenError as exc:
            raise _unauthorized("Authentication token has expired. Please sign in again.") from exc
        except firebase_auth.RevokedIdTokenError as exc:
            logger.info("Rejected revoked Firebase ID token.")
            raise _unauthorized("Authentication session has been revoked or disabled.") from exc
        except firebase_auth.UserDisabledError as exc:
            logger.info("Rejected Firebase ID token for disabled user.")
            raise _unauthorized("Authentication session has been revoked or disabled.") from exc
        except firebase_auth.UserNotFoundError as exc:
            logger.info("Rejected Firebase ID token for missing user record.")
            raise _unauthorized("Authentication session has been revoked or disabled.") from exc
        except (firebase_auth.InvalidIdTokenError, ValueError) as exc:
            raise _unauthorized("Invalid authentication token.") from exc
        except firebase_auth.CertificateFetchError as exc:
            logger.warning(
                "Unable to fetch Firebase verification certificates (%s).",
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Unable to fetch Firebase verification certificates.",
            ) from exc
        except (google_auth_exceptions.GoogleAuthError, FirebaseError, OSError) as exc:
            logger.error(
                "Firebase Admin token verification failed safely (%s).",
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service is temporarily unavailable.",
            ) from exc
    elif settings.firebase_project_id:
        try:
            verified = google_id_token.verify_firebase_token(
                cleaned_token,
                _get_google_request(),
                audience=settings.firebase_project_id,
            )
            decoded = dict(verified)
        except google_auth_exceptions.TransportError as exc:
            logger.warning(
                "Unable to fetch Google/Firebase verification certificates (%s).",
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Unable to fetch Firebase verification certificates.",
            ) from exc
        except (google_auth_exceptions.GoogleAuthError, ValueError) as exc:
            detail_msg = str(exc).lower()
            if "expired" in detail_msg:
                raise _unauthorized(
                    "Authentication token has expired. Please sign in again."
                ) from exc
            raise _unauthorized("Invalid authentication token.") from exc
    else:
        logger.error("Firebase authentication is not configured.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Authentication service is temporarily unavailable."
                if settings.is_production
                else "Firebase authentication is not configured. Set FIREBASE_PROJECT_ID or Firebase credentials."
            ),
        )

    uid = str(decoded.get("uid") or decoded.get("sub") or "").strip()
    if not uid:
        raise _unauthorized("Authenticated token does not include a valid user ID.")

    email_raw = decoded.get("email")
    email = str(email_raw).strip() if isinstance(email_raw, str) and email_raw.strip() else None
    name_raw = decoded.get("name")
    name = str(name_raw).strip() if isinstance(name_raw, str) and name_raw.strip() else None
    email_verified = bool(decoded.get("email_verified", False))
    if settings.firebase_require_email_verified and not email_verified:
        raise _forbidden(
            "Email verification required. Verify your email address before accessing this resource."
        )

    return AuthenticatedUser(
        uid=uid,
        email=email,
        email_verified=email_verified,
        name=name,
    )


def get_current_user(
    credentials_obj: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency enforcing valid Firebase Bearer authentication."""
    if (
        credentials_obj is None
        or credentials_obj.scheme.lower() != "bearer"
        or not credentials_obj.credentials.strip()
    ):
        raise _unauthorized("Authentication required. Provide a valid Bearer token.")

    return verify_firebase_id_token(credentials_obj.credentials, settings)
