"""Shared Redis and local fallback rate limiting for protected RoadGuard AI endpoints."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import hashlib
import logging
import math
from threading import Lock
import time
from typing import Callable, Deque, Dict, Literal, Optional, Tuple

from fastapi import Depends, HTTPException, Request, status
from redis import ConnectionPool, Redis
from redis.exceptions import RedisError

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user

logger = logging.getLogger("roadguard.rate_limit")

RateLimitScope = Literal["uid", "ip"]

# Atomic fixed-window counter with race-free PTTL initialization/recovery.
# Returns {allowed (1|0), retry_after_seconds}.
ATOMIC_RATE_LIMIT_LUA = """
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])

if not limit or limit <= 0 then
    return {1, 0}
end

local current = redis.call('INCR', key)
if current == 1 then
    redis.call('PEXPIRE', key, window_ms)
else
    local pttl = redis.call('PTTL', key)
    if pttl < 0 then
        redis.call('PEXPIRE', key, window_ms)
    end
end

if current > limit then
    local pttl = redis.call('PTTL', key)
    local retry_after = 1
    if pttl and pttl > 0 then
        retry_after = math.max(1, math.ceil(pttl / 1000))
    end
    return {0, retry_after}
end

return {1, 0}
""".strip()


class RateLimiterUnavailableError(RuntimeError):
    """Raised when required shared Redis rate limiting fails in production."""


@dataclass(frozen=True)
class RateLimitHealthSnapshot:
    """Sanitized status of the rate-limiter infrastructure (no secrets or URLs)."""

    enabled: bool
    backend: Literal["redis", "memory"]
    redis_configured: bool
    status: Literal["ready", "degraded", "unavailable", "disabled"]
    message: str


def resolve_client_ip(request: Request) -> str:
    """Resolve direct client IP from ASGI connection without trusting spoofable headers."""
    if request.client and request.client.host and request.client.host.strip():
        return request.client.host.strip()
    return "unknown"


def build_rate_limit_key(
    *,
    prefix: str,
    bucket: str,
    scope: RateLimitScope,
    identifier: str,
) -> str:
    """Build collision-safe hashed rate-limit key without storing raw UIDs, IPs, or tokens."""
    digest = hashlib.sha256(f"{scope}:{identifier}".encode("utf-8")).hexdigest()[:32]
    return f"{prefix}:{scope}:{bucket}:{digest}"


class SlidingWindowRateLimiter:
    """Thread-safe local in-memory sliding-window counter (development fallback)."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._windows: Dict[str, Deque[float]] = {}

    def check(self, key: str, limit: int, window_seconds: float) -> Tuple[bool, int]:
        """Record request if under limit; return (allowed, retry_after_seconds)."""
        if limit <= 0:
            return True, 0

        now = time.monotonic()
        cutoff = now - window_seconds

        with self._lock:
            bucket = self._windows.get(key)
            if bucket is None:
                bucket = deque()
                self._windows[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                oldest = bucket[0]
                retry_after = max(1, int(math.ceil(oldest + window_seconds - now)))
                return False, retry_after

            bucket.append(now)

            # Opportunistically evict stale empty buckets if map grows large.
            if len(self._windows) > 2048:
                stale_keys = [k for k, v in self._windows.items() if not v]
                for stale_key in stale_keys:
                    del self._windows[stale_key]

            return True, 0

    def reset(self) -> None:
        """Clear all rate-limit counters."""
        with self._lock:
            self._windows.clear()


class RedisRateLimiterBackend:
    """Pooled Redis rate-limiter backend using an atomic Lua script."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._pools: Dict[Tuple[str, float, float], ConnectionPool] = {}
        self._clients: Dict[Tuple[str, float, float], Redis] = {}
        self._health_lock = Lock()
        self._health_cache: Dict[str, Tuple[float, bool]] = {}

    @staticmethod
    def _pool_kwargs(
        redis_url: str,
        *,
        connect_timeout: float,
        socket_timeout: float,
    ) -> dict:
        kwargs: dict = {
            "socket_connect_timeout": connect_timeout,
            "socket_timeout": socket_timeout,
            "health_check_interval": 30,
            "retry_on_timeout": False,
        }
        if redis_url.lower().startswith("rediss://"):
            kwargs["ssl_cert_reqs"] = "required"
            kwargs["ssl_check_hostname"] = True
        return kwargs

    def get_client(
        self,
        settings: Settings,
        *,
        socket_timeout_override: Optional[float] = None,
    ) -> Optional[Redis]:
        """Return a cached pooled Redis client for the configured URL, or None if unconfigured."""
        redis_url = (settings.redis_url or "").strip()
        if not redis_url:
            return None

        connect_timeout = float(settings.redis_connect_timeout_seconds)
        socket_timeout = float(
            socket_timeout_override
            if socket_timeout_override is not None
            else settings.redis_socket_timeout_seconds
        )
        cache_key = (redis_url, connect_timeout, socket_timeout)

        with self._lock:
            existing = self._clients.get(cache_key)
            if existing is not None:
                return existing

            pool = ConnectionPool.from_url(
                redis_url,
                **self._pool_kwargs(
                    redis_url,
                    connect_timeout=connect_timeout,
                    socket_timeout=socket_timeout,
                ),
            )
            client = Redis(connection_pool=pool)
            self._pools[cache_key] = pool
            self._clients[cache_key] = client
            return client

    def check(
        self,
        *,
        client: Redis,
        key: str,
        limit: int,
        window_seconds: float,
    ) -> Tuple[bool, int]:
        """Execute atomic Lua rate-limit check on Redis."""
        if limit <= 0:
            return True, 0

        window_ms = max(1000, int(round(window_seconds * 1000)))
        raw_result = client.eval(ATOMIC_RATE_LIMIT_LUA, 1, key, int(limit), window_ms)
        if not isinstance(raw_result, (list, tuple)) or len(raw_result) < 2:
            raise RedisError("Unexpected response format from Redis rate-limit script.")

        allowed = int(raw_result[0]) == 1
        retry_after = max(0, int(raw_result[1])) if allowed else max(1, int(raw_result[1]))
        return allowed, retry_after

    def ping(self, settings: Settings) -> bool:
        """Check Redis reachability with bounded caching to avoid excessive PING traffic."""
        redis_url = (settings.redis_url or "").strip()
        if not redis_url:
            return False

        cache_ttl = float(settings.redis_health_cache_ttl_seconds)
        now = time.monotonic()
        if cache_ttl > 0.0:
            with self._health_lock:
                cached = self._health_cache.get(redis_url)
                if cached is not None and (now - cached[0]) < cache_ttl:
                    return cached[1]

        healthy = False
        try:
            client = self.get_client(
                settings,
                socket_timeout_override=float(settings.redis_health_check_timeout_seconds),
            )
            if client is not None:
                healthy = bool(client.ping())
        except (RedisError, OSError, TimeoutError, ValueError) as exc:
            logger.warning("Redis health check failed (%s).", type(exc).__name__)
            healthy = False

        if cache_ttl > 0.0:
            with self._health_lock:
                self._health_cache[redis_url] = (now, healthy)
        return healthy

    def clear_health_cache(self) -> None:
        """Clear cached Redis ping status."""
        with self._health_lock:
            self._health_cache.clear()

    def close(self) -> None:
        """Close all managed Redis clients and connection pools cleanly."""
        with self._lock:
            pools = list(self._pools.values())
            clients = list(self._clients.values())
            self._pools.clear()
            self._clients.clear()

        self.clear_health_cache()

        for client in clients:
            try:
                client.close()
            except Exception:
                pass
        for pool in pools:
            try:
                pool.disconnect()
            except Exception:
                pass


class HybridRateLimiter:
    """Coordinates Redis shared rate limiting in prod/dev and local fallback in dev."""

    def __init__(self) -> None:
        self._memory = SlidingWindowRateLimiter()
        self._redis = RedisRateLimiterBackend()

    def check(self, key: str, limit: int, window_seconds: float) -> Tuple[bool, int]:
        """Execute direct in-memory check (preserves legacy unit interface)."""
        return self._memory.check(key=key, limit=limit, window_seconds=window_seconds)

    def check_request(
        self,
        *,
        key: str,
        limit: int,
        window_seconds: float,
        settings: Settings,
    ) -> Tuple[bool, int]:
        """Enforce shared Redis rate limits in prod, or Redis/memory fallback in dev."""
        if limit <= 0:
            return True, 0

        if settings.is_production:
            try:
                client = self._redis.get_client(settings)
                if client is None:
                    logger.error("Shared Redis rate limiter unconfigured in production.")
                    raise RateLimiterUnavailableError(
                        "Shared Redis rate limiter is not configured for production."
                    )
                return self._redis.check(
                    client=client,
                    key=key,
                    limit=limit,
                    window_seconds=window_seconds,
                )
            except (RedisError, OSError, TimeoutError, ValueError) as exc:
                logger.error(
                    "Shared Redis rate-limit check failed in production (%s).",
                    type(exc).__name__,
                )
                raise RateLimiterUnavailableError(
                    "Shared Redis rate-limit service is unavailable."
                ) from exc

        # Development / test environment: use Redis if configured, falling back safely to memory.
        if (settings.redis_url or "").strip():
            try:
                client = self._redis.get_client(settings)
                if client is not None:
                    return self._redis.check(
                        client=client,
                        key=key,
                        limit=limit,
                        window_seconds=window_seconds,
                    )
            except (RedisError, OSError, TimeoutError, ValueError) as exc:
                logger.warning(
                    "Redis rate limiter unavailable in development (%s); using in-memory fallback.",
                    type(exc).__name__,
                )

        return self._memory.check(key=key, limit=limit, window_seconds=window_seconds)

    def init_pool(self, settings: Settings) -> None:
        """Pre-initialize Redis pool during application startup when configured."""
        if (settings.redis_url or "").strip():
            self._redis.get_client(settings)

    def check_health(self, settings: Settings) -> RateLimitHealthSnapshot:
        """Inspect rate limiter and Redis readiness safely without exposing secrets/URLs."""
        effective_enabled = settings.rate_limit_enabled or settings.is_production
        redis_configured = bool((settings.redis_url or "").strip())

        if not effective_enabled:
            return RateLimitHealthSnapshot(
                enabled=False,
                backend="memory",
                redis_configured=redis_configured,
                status="disabled",
                message="Rate limiting is disabled in configuration.",
            )

        if settings.is_production:
            if not redis_configured:
                return RateLimitHealthSnapshot(
                    enabled=True,
                    backend="redis",
                    redis_configured=False,
                    status="unavailable",
                    message="Shared Redis rate limiter is not configured.",
                )
            if self._redis.ping(settings):
                return RateLimitHealthSnapshot(
                    enabled=True,
                    backend="redis",
                    redis_configured=True,
                    status="ready",
                    message="Shared Redis rate limiter ready.",
                )
            return RateLimitHealthSnapshot(
                enabled=True,
                backend="redis",
                redis_configured=True,
                status="unavailable",
                message="Shared Redis rate limiter unavailable.",
            )

        if not redis_configured:
            return RateLimitHealthSnapshot(
                enabled=True,
                backend="memory",
                redis_configured=False,
                status="ready",
                message="Using local in-memory rate limiter for development.",
            )

        if self._redis.ping(settings):
            return RateLimitHealthSnapshot(
                enabled=True,
                backend="redis",
                redis_configured=True,
                status="ready",
                message="Shared Redis rate limiter ready.",
            )

        return RateLimitHealthSnapshot(
            enabled=True,
            backend="memory",
            redis_configured=True,
            status="degraded",
            message="Redis rate limiter unavailable; using local in-memory fallback in development.",
        )

    def reset(self) -> None:
        """Reset local counters and cached Redis health state (for isolated tests)."""
        self._memory.reset()
        self._redis.clear_health_cache()

    def close(self) -> None:
        """Release managed Redis resources cleanly on application shutdown."""
        self._redis.close()


rate_limiter = HybridRateLimiter()


def init_rate_limiter(settings: Settings) -> None:
    """Initialize rate limiter resources on application startup."""
    rate_limiter.init_pool(settings)


def close_rate_limiter() -> None:
    """Close rate limiter Redis connection pools on application shutdown."""
    rate_limiter.close()


def _apply_rate_limit(
    *,
    bucket: str,
    scope: RateLimitScope,
    identifier: str,
    limit: int,
    window_seconds: float,
    settings: Settings,
) -> None:
    key = build_rate_limit_key(
        prefix=settings.redis_key_prefix,
        bucket=bucket,
        scope=scope,
        identifier=identifier,
    )
    try:
        allowed, retry_after = rate_limiter.check_request(
            key=key,
            limit=limit,
            window_seconds=window_seconds,
            settings=settings,
        )
    except RateLimiterUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Rate limiting service is temporarily unavailable.",
        ) from exc

    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests for this action. Please wait briefly and try again.",
            headers={"Retry-After": str(retry_after)},
        )


def enforce_rate_limit(
    bucket: str,
    limit_getter: Callable[[Settings], int],
    *,
    window_seconds: float = 60.0,
) -> Callable[..., AuthenticatedUser]:
    """Create a FastAPI dependency that authenticates the caller and enforces UID-based rate limits."""

    def _dependency(
        current_user: AuthenticatedUser = Depends(get_current_user),
        settings: Settings = Depends(get_settings),
    ) -> AuthenticatedUser:
        if settings.firebase_require_email_verified and not current_user.email_verified:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Email verification required. Verify your email address before accessing this resource.",
            )

        if not settings.rate_limit_enabled and not settings.is_production:
            return current_user

        _apply_rate_limit(
            bucket=bucket,
            scope="uid",
            identifier=current_user.uid,
            limit=limit_getter(settings),
            window_seconds=window_seconds,
            settings=settings,
        )
        return current_user

    return _dependency


def enforce_ip_rate_limit(
    bucket: str,
    limit_getter: Callable[[Settings], int],
    *,
    window_seconds: float = 60.0,
) -> Callable[..., str]:
    """Create a FastAPI dependency enforcing client-IP rate limits safely without trusting spoofed headers."""

    def _dependency(
        request: Request,
        settings: Settings = Depends(get_settings),
    ) -> str:
        client_ip = resolve_client_ip(request)
        if not settings.rate_limit_enabled and not settings.is_production:
            return client_ip

        _apply_rate_limit(
            bucket=bucket,
            scope="ip",
            identifier=client_ip,
            limit=limit_getter(settings),
            window_seconds=window_seconds,
            settings=settings,
        )
        return client_ip

    return _dependency
