"""Application configuration loaded from environment variables."""

from functools import lru_cache
import json
import os
from pathlib import Path
import re
from typing import List, Optional
from urllib.parse import urlparse

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url

BACKEND_ROOT = Path(__file__).resolve().parents[2]
_ALLOWED_ENVIRONMENTS = {
    "dev": "development",
    "development": "development",
    "test": "test",
    "testing": "testing",
    "staging": "staging",
    "prod": "production",
    "production": "production",
}
_PLACEHOLDER_FIREBASE_PROJECT_IDS = {
    "your-firebase-project-id",
    "changeme",
    "example",
}
_PLACEHOLDER_SIGNING_SECRETS = {
    "changeme",
    "secret",
    "dev-secret",
    "test-secret",
    "replace-with-strong-secret",
    "your-signing-secret",
    "your-drive-receipt-signing-secret",
}
_KEY_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
_REDIS_PREFIX_PATTERN = re.compile(r"^[A-Za-z0-9:_-]{1,64}$")
_PLACEHOLDER_REDIS_PASSWORDS = {"changeme", "password", "your-redis-password"}


class Settings(BaseSettings):
    """Centralized configuration for the RoadGuard AI backend."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "RoadGuard AI API"
    app_version: str = "0.1.0"
    environment: str = "development"
    api_prefix: str = "/api"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    allowed_hosts: str = ""

    database_url: str = f"sqlite:///{(BACKEND_ROOT / 'roadguard.db').as_posix()}"
    upload_dir: Path = BACKEND_ROOT / "uploads"
    annotated_dir: Path = BACKEND_ROOT / "uploads" / "annotated"
    models_dir: Path = BACKEND_ROOT / "models"
    max_upload_size_bytes: int = 10 * 1024 * 1024  # 10 MB
    max_drive_frame_size_bytes: int = 4 * 1024 * 1024  # 4 MB
    max_image_dimension: int = 8192
    max_image_pixels: int = 25_000_000  # 25 MP decompression-bomb guard
    model_weights_path: Path = BACKEND_ROOT / "models" / "roadguard_yolo.pt"
    model_confidence_threshold: float = 0.25
    model_photo_weights_path: Optional[Path] = None
    model_photo_confidence_threshold: float = 0.30
    model_candidate_confidence_threshold: float = 0.10
    model_iou_threshold: float = 0.45
    model_inference_imgsz: int = 640
    model_photo_adaptive_imgsz: int = 1280
    model_photo_highres_min_dim: int = 1000
    inference_lock_timeout_seconds: float = 15.0
    drive_inference_lock_timeout_seconds: float = 3.0

    firebase_project_id: Optional[str] = None
    firebase_credentials_path: Optional[Path] = None
    firebase_credentials_json: Optional[str] = None
    firebase_check_revoked: bool = False
    firebase_require_email_verified: bool = True

    drive_receipt_signing_secret: Optional[str] = None
    drive_receipt_key_id: str = "v1"

    rate_limit_enabled: bool = True
    rate_limit_upload_per_minute: int = 30
    rate_limit_analyze_per_minute: int = 20
    rate_limit_read_per_minute: int = 120
    rate_limit_drive_detect_per_minute: int = 360
    rate_limit_drive_events_per_minute: int = 120
    rate_limit_delete_per_minute: int = 60

    redis_url: Optional[str] = None
    redis_connect_timeout_seconds: float = 2.0
    redis_socket_timeout_seconds: float = 2.0
    redis_health_check_timeout_seconds: float = 1.5
    redis_health_cache_ttl_seconds: float = 5.0
    redis_key_prefix: str = "roadguard:rl"

    @property
    def is_production(self) -> bool:
        """Return True when running in production mode."""
        return self.environment == "production"

    @property
    def is_development(self) -> bool:
        """Return True when running in local development mode."""
        return self.environment == "development"

    @property
    def effective_firebase_check_revoked(self) -> bool:
        """Return True when Firebase ID token revocation checks must be enforced."""
        return True if self.is_production else self.firebase_check_revoked

    @property
    def cors_origin_list(self) -> List[str]:
        """Parse comma-separated CORS origins from configuration."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def allowed_host_list(self) -> List[str]:
        """Parse optional comma-separated TrustedHostMiddleware hostnames."""
        return [host.strip() for host in self.allowed_hosts.split(",") if host.strip()]

    @field_validator("environment", mode="before")
    @classmethod
    def normalize_environment(cls, value: object) -> str:
        """Normalize and validate deployment environment names."""
        raw = str(value or "").strip().lower()
        normalized = _ALLOWED_ENVIRONMENTS.get(raw)
        if normalized is None:
            raise ValueError(
                "ENVIRONMENT must be one of: development, test, testing, staging, production."
            )
        return normalized

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        """Fail safely in production if CORS or Firebase auth security config is missing or unsafe."""
        if not self.api_prefix.startswith("/"):
            raise ValueError("API_PREFIX must start with '/'.")

        if not self.is_production:
            return self

        origins = self.cors_origin_list
        if not origins:
            raise ValueError(
                "Production CORS_ORIGINS must specify at least one explicit origin."
            )

        for origin in origins:
            if "*" in origin:
                raise ValueError(
                    "Wildcard CORS origins ('*') are not allowed in production."
                )
            parsed = urlparse(origin)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.netloc
                or parsed.username
                or parsed.password
                or parsed.path not in ("", "/")
                or parsed.params
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError(
                    "Each production CORS origin must be a valid http(s) origin without wildcards or paths."
                )

        adc_path = (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
        project_id = (self.firebase_project_id or "").strip()
        if project_id.lower() in _PLACEHOLDER_FIREBASE_PROJECT_IDS:
            raise ValueError(
                "FIREBASE_PROJECT_ID cannot use an example placeholder value in production."
            )

        if self.firebase_credentials_json is not None:
            try:
                parsed_json = json.loads(self.firebase_credentials_json)
            except (ValueError, TypeError) as exc:
                raise ValueError(
                    "FIREBASE_CREDENTIALS_JSON must be valid JSON in production."
                ) from exc
            if not isinstance(parsed_json, dict) or not parsed_json:
                raise ValueError(
                    "FIREBASE_CREDENTIALS_JSON must decode to a non-empty JSON object in production."
                )

        if self.firebase_credentials_path is not None and not self.firebase_credentials_path.is_file():
            raise ValueError(
                "FIREBASE_CREDENTIALS_PATH must reference an existing file in production."
            )

        if adc_path and not Path(adc_path).is_file():
            raise ValueError(
                "GOOGLE_APPLICATION_CREDENTIALS must reference an existing file in production."
            )

        has_auth_config = bool(
            project_id
            or self.firebase_credentials_json
            or self.firebase_credentials_path is not None
            or adc_path
        )
        if not has_auth_config:
            raise ValueError(
                "Production mode requires Firebase authentication configuration "
                "(FIREBASE_PROJECT_ID or Firebase Admin credentials)."
            )

        if "firebase_check_revoked" in self.model_fields_set and not self.firebase_check_revoked:
            raise ValueError(
                "FIREBASE_CHECK_REVOKED cannot be disabled in production."
            )
        self.firebase_check_revoked = True

        signing_secret = (self.drive_receipt_signing_secret or "").strip()
        if not signing_secret:
            raise ValueError(
                "DRIVE_RECEIPT_SIGNING_SECRET is required in production."
            )
        if signing_secret.lower() in _PLACEHOLDER_SIGNING_SECRETS or len(signing_secret) < 32:
            raise ValueError(
                "DRIVE_RECEIPT_SIGNING_SECRET must be at least 32 non-placeholder characters in production."
            )

        if not self.rate_limit_enabled:
            raise ValueError(
                "RATE_LIMIT_ENABLED cannot be disabled in production."
            )

        redis_url = (self.redis_url or "").strip()
        if not redis_url:
            raise ValueError(
                "REDIS_URL is required for shared rate limiting in production."
            )
        parsed_redis = urlparse(redis_url)
        if (parsed_redis.password or "").strip().lower() in _PLACEHOLDER_REDIS_PASSWORDS:
            raise ValueError(
                "REDIS_URL cannot use a placeholder password in production."
            )

        return self

    @property
    def resolved_sqlite_path(self) -> Optional[Path]:
        """Return the resolved filesystem path for file-backed SQLite URLs, or None."""
        url = make_url(self.database_url)
        if url.get_backend_name() != "sqlite":
            return None
        db_name = url.database
        if not db_name or db_name == ":memory:" or db_name.startswith("file:"):
            return None
        return Path(db_name).resolve()

    @field_validator("database_url", mode="before")
    @classmethod
    def resolve_relative_sqlite_url(cls, value: object) -> str:
        """Resolve relative SQLite database paths against the backend root directory."""
        raw_url = str(value).strip()
        url = make_url(raw_url)
        if url.get_backend_name() != "sqlite":
            return raw_url

        db_name = url.database
        if not db_name or db_name == ":memory:" or db_name.startswith("file:"):
            return raw_url

        db_path = Path(db_name)
        if not db_path.is_absolute():
            resolved = (BACKEND_ROOT / db_path).resolve()
            rebuilt = f"{url.drivername}:///{resolved.as_posix()}"
            if url.query:
                from urllib.parse import urlencode

                rebuilt = f"{rebuilt}?{urlencode(url.query, doseq=True)}"
            return rebuilt
        return raw_url

    @field_validator(
        "upload_dir",
        "annotated_dir",
        "models_dir",
        "model_weights_path",
        mode="before",
    )
    @classmethod
    def resolve_relative_paths(cls, value: object) -> Path:
        """Resolve relative paths against the backend root directory."""
        path = Path(str(value))
        if not path.is_absolute():
            return (BACKEND_ROOT / path).resolve()
        return path

    @field_validator("firebase_credentials_path", "model_photo_weights_path", mode="before")
    @classmethod
    def resolve_optional_credentials_path(cls, value: object) -> Optional[Path]:
        """Resolve optional file path settings against backend root."""
        if value is None:
            return None
        raw = str(value).strip()
        if not raw:
            return None
        path = Path(raw)
        if not path.is_absolute():
            return (BACKEND_ROOT / path).resolve()
        return path

    @field_validator("drive_receipt_key_id", mode="before")
    @classmethod
    def validate_drive_receipt_key_id(cls, value: object) -> str:
        """Validate active Drive receipt key identifier format."""
        cleaned = str(value or "").strip()
        if not _KEY_ID_PATTERN.fullmatch(cleaned):
            raise ValueError(
                "DRIVE_RECEIPT_KEY_ID must be 1-32 alphanumeric, dash, or underscore characters."
            )
        return cleaned

    @field_validator("redis_url", mode="before")
    @classmethod
    def validate_redis_url(cls, value: object) -> Optional[str]:
        """Validate optional Redis URL scheme and host without echoing credentials in errors."""
        if value is None:
            return None
        stripped = str(value).strip()
        if not stripped:
            return None
        parsed = urlparse(stripped)
        if parsed.scheme.lower() not in {"redis", "rediss"} or not parsed.hostname:
            raise ValueError(
                "REDIS_URL must be a valid redis:// or rediss:// URL with a hostname."
            )
        return stripped

    @field_validator(
        "redis_connect_timeout_seconds",
        "redis_socket_timeout_seconds",
        "redis_health_check_timeout_seconds",
        mode="after",
    )
    @classmethod
    def validate_positive_redis_timeouts(cls, value: float) -> float:
        """Ensure Redis timeout settings are finite and strictly positive."""
        if value <= 0.0 or value > 30.0:
            raise ValueError("Redis timeout settings must be > 0 and <= 30 seconds.")
        return value

    @field_validator("redis_health_cache_ttl_seconds", mode="after")
    @classmethod
    def validate_redis_health_cache_ttl(cls, value: float) -> float:
        """Ensure Redis health check cache TTL is non-negative and bounded."""
        if value < 0.0 or value > 60.0:
            raise ValueError("REDIS_HEALTH_CACHE_TTL_SECONDS must be between 0 and 60.")
        return value

    @field_validator("redis_key_prefix", mode="before")
    @classmethod
    def validate_redis_key_prefix(cls, value: object) -> str:
        """Validate Redis rate-limit key prefix format."""
        cleaned = str(value or "").strip()
        if not _REDIS_PREFIX_PATTERN.fullmatch(cleaned):
            raise ValueError(
                "REDIS_KEY_PREFIX must be 1-64 alphanumeric, colon, dash, or underscore characters."
            )
        return cleaned

    @field_validator(
        "firebase_project_id",
        "firebase_credentials_json",
        "drive_receipt_signing_secret",
        mode="before",
    )
    @classmethod
    def normalize_optional_str(cls, value: object) -> Optional[str]:
        """Normalize blank optional environment strings to None."""
        if value is None:
            return None
        stripped = str(value).strip()
        return stripped if stripped else None


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
