"""HMAC-SHA256 integrity receipts and verification for Drive Mode hazard events."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import hmac
import json
import logging
import math
import re
import secrets
import threading
from typing import Any, Dict, Optional, Tuple

from app.core.config import _PLACEHOLDER_SIGNING_SECRETS, Settings
from app.models.drive import DriveHazardEvent
from app.schemas.drive import ReceiptVerificationStatus

RECEIPT_VERSION = 1
_HEX_64_PATTERN = re.compile(r"^[0-9a-f]{64}$")
logger = logging.getLogger("roadguard.drive.receipts")

_DEV_SECRET_LOCK = threading.Lock()
_dev_ephemeral_secret: Optional[bytes] = None


class DriveReceiptConfigurationError(RuntimeError):
    """Raised when Drive receipt signing/verification cannot be configured safely."""


@dataclass(frozen=True)
class ReceiptVerificationResult:
    """Result of server-side HMAC-SHA256 integrity verification for a Drive event."""

    receipt_status: ReceiptVerificationStatus
    verified: bool
    is_legacy_unsigned: bool
    receipt_version: Optional[int]
    receipt_key_id: Optional[str]
    message: str


def _get_or_create_dev_ephemeral_secret() -> bytes:
    """Return a cryptographically random per-process dev secret without hardcoding."""
    global _dev_ephemeral_secret
    with _DEV_SECRET_LOCK:
        if _dev_ephemeral_secret is None:
            _dev_ephemeral_secret = secrets.token_bytes(32)
        return _dev_ephemeral_secret


def resolve_receipt_signing_key(settings: Settings) -> Tuple[str, bytes]:
    """Return (active_key_id, secret_bytes), failing safely if production secret is missing."""
    key_id = (settings.drive_receipt_key_id or "").strip() or "v1"
    raw_secret = (settings.drive_receipt_signing_secret or "").strip()

    if settings.is_production:
        if (
            not raw_secret
            or raw_secret.lower() in _PLACEHOLDER_SIGNING_SECRETS
            or len(raw_secret) < 32
        ):
            logger.error("Drive receipt signing secret missing or weak in production.")
            raise DriveReceiptConfigurationError(
                "Drive hazard receipt signing is not configured safely for production."
            )
        return key_id, raw_secret.encode("utf-8")

    if raw_secret:
        return key_id, raw_secret.encode("utf-8")

    return key_id, _get_or_create_dev_ephemeral_secret()


def _canonical_utc_timestamp(dt: Optional[datetime]) -> Optional[str]:
    """Serialize naive/aware UTC datetimes deterministically to microsecond UTC ISO-8601."""
    if dt is None:
        return None
    utc_dt = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return utc_dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _canonical_float(value: Optional[float]) -> Optional[float]:
    """Normalize float representation (collapsing -0.0 and rejecting non-finite values)."""
    if value is None:
        return None
    num = float(value)
    if not math.isfinite(num):
        return None
    return 0.0 if num == 0.0 else num


def build_canonical_receipt_payload(
    record: DriveHazardEvent,
    *,
    receipt_version: int,
    key_id: str,
) -> Dict[str, Any]:
    """Build deterministic canonical payload strictly from persisted event fields."""
    hazard_classes = (
        [str(cls_name) for cls_name in record.hazard_classes]
        if isinstance(record.hazard_classes, list)
        else record.hazard_classes
    )
    return {
        "receipt_version": int(receipt_version),
        "key_id": str(key_id),
        "event_id": record.event_id,
        "session_id": record.session_id,
        "user_uid": record.user_uid,
        "primary_class": record.primary_class,
        "hazard_classes": hazard_classes,
        "detection_count": int(record.detection_count),
        "peak_confidence": _canonical_float(record.peak_confidence),
        "severity_level": record.severity_level,
        "risk_score": _canonical_float(record.risk_score),
        "risk_level": record.risk_level,
        "consecutive_frames": (
            int(record.consecutive_frames)
            if record.consecutive_frames is not None
            else None
        ),
        "detected_at": _canonical_utc_timestamp(record.detected_at),
        "created_at": _canonical_utc_timestamp(record.created_at),
        "latitude": _canonical_float(record.latitude),
        "longitude": _canonical_float(record.longitude),
        "location_accuracy_m": _canonical_float(record.location_accuracy_m),
        "location_captured_at": _canonical_utc_timestamp(record.location_captured_at),
        "location_source": record.location_source,
    }


def _canonical_json_bytes(payload: Dict[str, Any]) -> bytes:
    """Serialize canonical payload deterministically with sorted keys and ASCII encoding."""
    return json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
        allow_nan=False,
    ).encode("utf-8")


def _compute_hmac_hex(secret_bytes: bytes, payload: Dict[str, Any]) -> str:
    """Compute lowercase hexadecimal HMAC-SHA256 digest over canonical payload bytes."""
    message_bytes = _canonical_json_bytes(payload)
    return hmac.new(secret_bytes, message_bytes, hashlib.sha256).hexdigest()


def sign_drive_hazard_event(
    record: DriveHazardEvent,
    settings: Settings,
) -> Tuple[int, str, str]:
    """Attach an HMAC-SHA256 integrity receipt to a newly created DriveHazardEvent."""
    key_id, secret_bytes = resolve_receipt_signing_key(settings)
    payload = build_canonical_receipt_payload(
        record,
        receipt_version=RECEIPT_VERSION,
        key_id=key_id,
    )
    signature = _compute_hmac_hex(secret_bytes, payload)
    record.receipt_version = RECEIPT_VERSION
    record.receipt_key_id = key_id
    record.receipt_signature = signature
    return RECEIPT_VERSION, key_id, signature


def verify_drive_hazard_receipt(
    record: DriveHazardEvent,
    settings: Settings,
) -> ReceiptVerificationResult:
    """Verify persisted DriveHazardEvent integrity without mutating or re-signing the row."""
    if (
        record.receipt_version is None
        and record.receipt_key_id is None
        and record.receipt_signature is None
    ):
        return ReceiptVerificationResult(
            receipt_status="unsigned_legacy",
            verified=False,
            is_legacy_unsigned=True,
            receipt_version=None,
            receipt_key_id=None,
            message="Legacy event record does not have an integrity receipt.",
        )

    active_key_id, secret_bytes = resolve_receipt_signing_key(settings)

    stored_version = record.receipt_version
    stored_key_id = record.receipt_key_id
    stored_sig = record.receipt_signature

    if (
        stored_version is None
        or not isinstance(stored_key_id, str)
        or not stored_key_id
        or not isinstance(stored_sig, str)
        or not stored_sig
    ):
        return ReceiptVerificationResult(
            receipt_status="invalid",
            verified=False,
            is_legacy_unsigned=False,
            receipt_version=stored_version,
            receipt_key_id=stored_key_id,
            message="Drive hazard event integrity receipt is incomplete or malformed.",
        )

    key_matches = bool(
        stored_key_id.isascii()
        and active_key_id.isascii()
        and hmac.compare_digest(stored_key_id, active_key_id)
    )
    if not key_matches:
        return ReceiptVerificationResult(
            receipt_status="invalid",
            verified=False,
            is_legacy_unsigned=False,
            receipt_version=stored_version,
            receipt_key_id=stored_key_id,
            message="Drive hazard event integrity receipt could not be verified under the active signing key.",
        )

    version_ok = stored_version == RECEIPT_VERSION
    sig_format_ok = bool(stored_sig.isascii() and _HEX_64_PATTERN.fullmatch(stored_sig))

    try:
        canonical_payload = build_canonical_receipt_payload(
            record,
            receipt_version=RECEIPT_VERSION,
            key_id=active_key_id,
        )
        expected_sig = _compute_hmac_hex(secret_bytes, canonical_payload)
    except (TypeError, ValueError) as exc:
        logger.warning(
            "Canonical receipt serialization failed during verification of %s (%s).",
            record.event_id,
            type(exc).__name__,
        )
        return ReceiptVerificationResult(
            receipt_status="invalid",
            verified=False,
            is_legacy_unsigned=False,
            receipt_version=stored_version,
            receipt_key_id=stored_key_id,
            message="Drive hazard event integrity receipt is invalid or corrupted.",
        )

    candidate_sig = stored_sig if sig_format_ok else ""
    digest_matches = hmac.compare_digest(expected_sig, candidate_sig)

    if version_ok and sig_format_ok and digest_matches:
        return ReceiptVerificationResult(
            receipt_status="verified",
            verified=True,
            is_legacy_unsigned=False,
            receipt_version=stored_version,
            receipt_key_id=stored_key_id,
            message="Drive hazard event integrity receipt verified.",
        )

    return ReceiptVerificationResult(
        receipt_status="invalid",
        verified=False,
        is_legacy_unsigned=False,
        receipt_version=stored_version,
        receipt_key_id=stored_key_id,
        message="Drive hazard event integrity receipt is invalid or corrupted.",
    )
