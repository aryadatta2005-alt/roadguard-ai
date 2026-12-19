"""Tests for Security Step 4: shared Redis rate limiting, fail-closed prod behavior, and health."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import struct
import sys
from threading import Lock
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import (
    ATOMIC_RATE_LIMIT_LUA,
    HybridRateLimiter,
    RateLimiterUnavailableError,
    build_rate_limit_key,
    enforce_ip_rate_limit,
    rate_limiter,
)
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import create_app


def _build_valid_png(width: int = 32, height: int = 32) -> bytes:
    """Construct a valid decodable PNG for upload and detect rate-limit tests."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    row = b"\x00" + (b"\x30\x35\x40" * width)
    compressed = zlib.compress(row * height)
    idat_crc = zlib.crc32(b"IDAT" + compressed) & 0xFFFFFFFF
    idat_chunk = struct.pack(">I", len(compressed)) + b"IDAT" + compressed + struct.pack(">I", idat_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + idat_chunk + iend_chunk


class _FakeClock:
    def __init__(self, initial_ms: int = 1_000_000) -> None:
        self.now_ms = initial_ms

    def advance_ms(self, delta_ms: int) -> None:
        self.now_ms += delta_ms


class _FakeRedisServer:
    """Thread-safe in-process Redis behavioral double executing the atomic rate-limit Lua contract."""

    def __init__(self, clock: _FakeClock | None = None) -> None:
        self.clock = clock or _FakeClock()
        self.lock = Lock()
        self.counters: dict[str, int] = {}
        self.expires_at_ms: dict[str, int | None] = {}
        self.eval_calls = 0
        self.ping_calls = 0
        self.unavailable = False
        self.failure_message = "Error connecting to redis://:super_secret_redis_pw@internal-redis:6379/0"

    def _evict_if_expired(self, key: str) -> None:
        exp = self.expires_at_ms.get(key)
        if exp is not None and self.clock.now_ms >= exp:
            self.counters.pop(key, None)
            self.expires_at_ms.pop(key, None)

    def ping(self) -> bool:
        self.ping_calls += 1
        if self.unavailable:
            raise RedisConnectionError(self.failure_message)
        return True

    def eval(self, script: str, numkeys: int, *args):
        if self.unavailable:
            raise RedisConnectionError(self.failure_message)
        assert script == ATOMIC_RATE_LIMIT_LUA
        assert numkeys == 1
        key = str(args[0])
        limit = int(args[1])
        window_ms = int(args[2])

        with self.lock:
            self.eval_calls += 1
            if limit <= 0:
                return [1, 0]

            self._evict_if_expired(key)
            current = self.counters.get(key, 0) + 1
            self.counters[key] = current

            if current == 1:
                self.expires_at_ms[key] = self.clock.now_ms + window_ms
            else:
                exp = self.expires_at_ms.get(key)
                if exp is None or exp <= self.clock.now_ms:
                    self.expires_at_ms[key] = self.clock.now_ms + window_ms

            if current > limit:
                exp = self.expires_at_ms[key]
                pttl = (exp - self.clock.now_ms) if exp is not None else window_ms
                retry_after = max(1, (pttl + 999) // 1000)
                return [0, retry_after]

            return [1, 0]


class _FakeRedisClient:
    def __init__(self, server: _FakeRedisServer) -> None:
        self._server = server

    def ping(self) -> bool:
        return self._server.ping()

    def eval(self, script: str, numkeys: int, *args):
        return self._server.eval(script, numkeys, *args)

    def close(self) -> None:
        return None


class RedisConfigValidationTests(unittest.TestCase):
    def test_production_requires_valid_redis_url_and_enabled_rate_limiting(self) -> None:
        for bad_url in (
            None,
            "",
            "   ",
            "http://localhost:6379/0",
            "redis:///0",
            "redis://:changeme@redis.example.com:6379/0",
        ):
            with self.subTest(redis_url=bad_url):
                with self.assertRaises(ValidationError):
                    Settings(
                        _env_file=None,
                        environment="production",
                        firebase_project_id="roadguard-prod-test",
                        cors_origins="https://app.roadguard.ai",
                        drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                        redis_url=bad_url,
                    )

        with self.assertRaises(ValidationError):
            Settings(
                _env_file=None,
                environment="production",
                firebase_project_id="roadguard-prod-test",
                cors_origins="https://app.roadguard.ai",
                drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                redis_url="rediss://:strongpass@redis.example.com:6380/0",
                rate_limit_enabled=False,
            )

        with self.assertRaises(ValidationError):
            Settings(
                _env_file=None,
                environment="development",
                redis_url="redis://localhost:6379/0",
                redis_connect_timeout_seconds=0.0,
            )

        valid_tls = Settings(
            _env_file=None,
            environment="production",
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="rediss://:strongpass@redis.example.com:6380/0",
        )
        self.assertEqual(valid_tls.redis_key_prefix, "roadguard:rl")
        self.assertGreater(valid_tls.redis_connect_timeout_seconds, 0.0)

    def test_rediss_pool_configures_tls_verification_and_timeouts(self) -> None:
        tls_settings = Settings(
            _env_file=None,
            environment="production",
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="rediss://:strongpass@redis.example.com:6380/0",
            redis_connect_timeout_seconds=1.25,
            redis_socket_timeout_seconds=1.75,
        )
        local_limiter = HybridRateLimiter()
        with patch("app.core.rate_limit.ConnectionPool.from_url") as mock_from_url:
            mock_from_url.return_value = unittest.mock.MagicMock()
            local_limiter._redis.get_client(tls_settings)

        _, kwargs = mock_from_url.call_args
        self.assertEqual(kwargs["socket_connect_timeout"], 1.25)
        self.assertEqual(kwargs["socket_timeout"], 1.75)
        self.assertEqual(kwargs["ssl_cert_reqs"], "required")
        self.assertTrue(kwargs["ssl_check_hostname"])
        local_limiter.close()


class SharedRedisAlgorithmTests(unittest.TestCase):
    def test_shared_counters_atomic_concurrency_expiration_and_key_privacy(self) -> None:
        clock = _FakeClock(initial_ms=1_000_000)
        shared_server = _FakeRedisServer(clock=clock)
        shared_client = _FakeRedisClient(shared_server)

        limiter_a = HybridRateLimiter()
        limiter_b = HybridRateLimiter()

        prod_settings = Settings(
            _env_file=None,
            environment="production",
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        key = build_rate_limit_key(
            prefix=prod_settings.redis_key_prefix,
            bucket="inspections:upload",
            scope="uid",
            identifier="sensitive-firebase-uid-123",
        )
        self.assertNotIn("sensitive-firebase-uid-123", key)
        self.assertTrue(key.startswith("roadguard:rl:uid:inspections:upload:"))

        with (
            patch.object(limiter_a._redis, "get_client", return_value=shared_client),
            patch.object(limiter_b._redis, "get_client", return_value=shared_client),
        ):
            # Alternate across two backend instances sharing the same Redis counters (limit=3)
            self.assertEqual(
                limiter_a.check_request(key=key, limit=3, window_seconds=60.0, settings=prod_settings),
                (True, 0),
            )
            self.assertEqual(
                limiter_b.check_request(key=key, limit=3, window_seconds=60.0, settings=prod_settings),
                (True, 0),
            )
            self.assertEqual(
                limiter_a.check_request(key=key, limit=3, window_seconds=60.0, settings=prod_settings),
                (True, 0),
            )
            allowed, retry_after = limiter_b.check_request(
                key=key, limit=3, window_seconds=60.0, settings=prod_settings
            )
            self.assertFalse(allowed)
            self.assertEqual(retry_after, 60)

            # Advance 45 seconds -> remaining retry_after shrinks to 15 seconds
            clock.advance_ms(45_000)
            allowed_later, retry_later = limiter_a.check_request(
                key=key, limit=3, window_seconds=60.0, settings=prod_settings
            )
            self.assertFalse(allowed_later)
            self.assertEqual(retry_later, 15)

            # Advance past full 60s expiry -> counter resets cleanly
            clock.advance_ms(16_000)
            self.assertEqual(
                limiter_a.check_request(key=key, limit=3, window_seconds=60.0, settings=prod_settings),
                (True, 0),
            )

            # Concurrent burst test: limit=5 across 12 parallel workers -> exactly 5 allowed
            concurrent_key = build_rate_limit_key(
                prefix=prod_settings.redis_key_prefix,
                bucket="drive:detect",
                scope="uid",
                identifier="burst-user",
            )

            def worker(idx: int) -> bool:
                target = limiter_a if idx % 2 == 0 else limiter_b
                ok, _ = target.check_request(
                    key=concurrent_key,
                    limit=5,
                    window_seconds=60.0,
                    settings=prod_settings,
                )
                return ok

            with ThreadPoolExecutor(max_workers=6) as pool:
                results = list(pool.map(worker, range(12)))
            self.assertEqual(sum(1 for r in results if r), 5)

        # Orphan key without TTL (pttl < 0) self-heals inside Lua script
        shared_server.counters["orphan:key"] = 5
        shared_server.expires_at_ms["orphan:key"] = None
        allowed_orphan, retry_orphan = limiter_a._redis.check(
            client=shared_client, key="orphan:key", limit=5, window_seconds=60.0
        )
        self.assertFalse(allowed_orphan)
        self.assertGreaterEqual(retry_orphan, 1)
        self.assertIsNotNone(shared_server.expires_at_ms["orphan:key"])


class RedisRateLimitingApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_redis_rl.db"
        self.db_url = f"sqlite:///{self.db_path.as_posix()}"
        self.test_engine = configure_sqlite_engine(
            create_engine(
                self.db_url,
                connect_args={"check_same_thread": False},
                future=True,
            )
        )
        self.TestSessionLocal = sessionmaker(
            autocommit=False,
            autoflush=False,
            bind=self.test_engine,
            future=True,
        )
        init_db(target_engine=self.test_engine)

        self.clock = _FakeClock()
        self.fake_server = _FakeRedisServer(clock=self.clock)
        self.fake_client = _FakeRedisClient(self.fake_server)

        self.prod_settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=BACKEND_ROOT / "models",
            model_weights_path=BACKEND_ROOT / "models" / "roadguard_yolo.pt",
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://:super_secret_redis_pw@internal-redis:6379/0",
            redis_health_cache_ttl_seconds=0.0,
            rate_limit_read_per_minute=4,
            rate_limit_upload_per_minute=2,
            rate_limit_analyze_per_minute=2,
            rate_limit_delete_per_minute=2,
            rate_limit_drive_events_per_minute=2,
            rate_limit_drive_detect_per_minute=2,
        )
        self.dev_redis_settings = Settings(
            _env_file=None,
            environment="development",
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=BACKEND_ROOT / "models",
            model_weights_path=BACKEND_ROOT / "models" / "roadguard_yolo.pt",
            firebase_project_id="roadguard-dev-test",
            redis_url="redis://:super_secret_redis_pw@internal-redis:6379/0",
            redis_health_cache_ttl_seconds=0.0,
            rate_limit_read_per_minute=3,
        )
        self.dev_memory_settings = Settings(
            _env_file=None,
            environment="development",
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=BACKEND_ROOT / "models",
            model_weights_path=BACKEND_ROOT / "models" / "roadguard_yolo.pt",
            firebase_project_id="roadguard-dev-test",
            redis_url=None,
            rate_limit_read_per_minute=3,
        )

        self.active_user = AuthenticatedUser(
            uid="rl-user-alpha",
            email="alpha@roadguard.ai",
            email_verified=True,
        )

    def tearDown(self) -> None:
        rate_limiter.reset()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _build_client(self, settings_obj: Settings, *, client_host: str = "203.0.113.10") -> TestClient:
        application = create_app(settings_obj)

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        application.dependency_overrides[get_db] = override_get_db
        application.dependency_overrides[get_current_user] = lambda: self.active_user
        return TestClient(application, client=(client_host, 50000))

    def test_authenticated_uid_limits_prevent_ip_switching_bypass_and_preserve_buckets(self) -> None:
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            client_ip_1 = self._build_client(self.prod_settings, client_host="198.51.100.10")
            client_ip_2 = self._build_client(self.prod_settings, client_host="198.51.100.99")

            # read limit is 4 across UID regardless of IP address
            for idx in range(4):
                c = client_ip_1 if idx % 2 == 0 else client_ip_2
                resp = c.get("/api/reports", headers={"X-Forwarded-For": f"10.0.0.{idx}"})
                self.assertEqual(resp.status_code, 200)

            blocked = client_ip_2.get("/api/reports", headers={"X-Forwarded-For": "10.0.0.250"})
            self.assertEqual(blocked.status_code, 429)
            self.assertIn("Retry-After", blocked.headers)
            self.assertGreaterEqual(int(blocked.headers["Retry-After"]), 1)

            # Different endpoint policy bucket ('inspections:upload') must not collide with 'reports:read'
            up_ok = client_ip_2.post(
                "/api/inspections/upload",
                files={"file": ("lane.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(up_ok.status_code, 201)

            # Different authenticated user gets independent quota
            self.active_user = AuthenticatedUser(
                uid="rl-user-beta",
                email="beta@roadguard.ai",
                email_verified=True,
            )
            beta_ok = client_ip_2.get("/api/reports")
            self.assertEqual(beta_ok.status_code, 200)

    def test_production_redis_outage_fails_closed_with_503_and_never_uses_local_limiter(self) -> None:
        prod_client = self._build_client(self.prod_settings)

        # Missing client in production raises RateLimiterUnavailableError directly
        bypassed_prod = Settings.model_construct(
            environment="production",
            redis_url=None,
            rate_limit_enabled=True,
            redis_key_prefix="roadguard:rl",
            redis_connect_timeout_seconds=1.0,
            redis_socket_timeout_seconds=1.0,
        )
        with self.assertRaises(RateLimiterUnavailableError):
            rate_limiter.check_request(
                key="roadguard:rl:uid:reports:read:x",
                limit=5,
                window_seconds=60.0,
                settings=bypassed_prod,
            )

        self.fake_server.unavailable = True
        with (
            patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client),
            self.assertLogs("roadguard.rate_limit", level="ERROR") as rl_logs,
        ):
            outage_resp = prod_client.get(
                "/api/reports",
                headers={"Authorization": "Bearer SECRET-SHOULD-NOT-APPEAR"},
            )

        self.assertEqual(outage_resp.status_code, 503)
        self.assertNotIn("super_secret_redis_pw", outage_resp.text)
        self.assertNotIn("internal-redis", outage_resp.text)
        joined_logs = "\n".join(rl_logs.output)
        self.assertNotIn("super_secret_redis_pw", joined_logs)
        self.assertNotIn("SECRET-SHOULD-NOT-APPEAR", joined_logs)

        # Redis recovers -> production rate limiting resumes immediately
        self.fake_server.unavailable = False
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            recovered_resp = prod_client.get("/api/reports")
        self.assertEqual(recovered_resp.status_code, 200)

    def test_development_falls_back_to_memory_on_redis_outage_and_works_without_redis(self) -> None:
        # 1. Pure in-memory development without Redis configured
        mem_client = self._build_client(self.dev_memory_settings)
        for _ in range(3):
            self.assertEqual(mem_client.get("/api/reports").status_code, 200)
        self.assertEqual(mem_client.get("/api/reports").status_code, 429)
        rate_limiter.reset()

        # 2. Dev with Redis configured -> outage falls back to in-memory limiter instead of 503
        dev_redis_client = self._build_client(self.dev_redis_settings)
        self.fake_server.unavailable = True
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            for _ in range(3):
                self.assertEqual(dev_redis_client.get("/api/reports").status_code, 200)
            fallback_blocked = dev_redis_client.get("/api/reports")
            self.assertEqual(fallback_blocked.status_code, 429)

            # Recovery resumes shared Redis cleanly
            self.fake_server.unavailable = False
            self.assertEqual(dev_redis_client.get("/api/reports").status_code, 200)

    def test_health_endpoint_reports_redis_states_without_leaking_secrets_or_consuming_limits(self) -> None:
        # 1. Dev without Redis -> memory ready, overall ok
        dev_mem_client = self._build_client(self.dev_memory_settings)
        h_mem = dev_mem_client.get("/api/health")
        self.assertEqual(h_mem.status_code, 200)
        self.assertEqual(h_mem.json()["status"], "ok")
        self.assertEqual(h_mem.json()["rate_limit"]["backend"], "memory")
        self.assertFalse(h_mem.json()["rate_limit"]["redis_configured"])
        self.assertEqual(h_mem.json()["rate_limit"]["status"], "ready")

        # 2. Dev with healthy Redis -> redis ready, overall ok
        dev_redis_client = self._build_client(self.dev_redis_settings)
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            h_dev_ok = dev_redis_client.get("/api/health")
            self.assertEqual(h_dev_ok.json()["status"], "ok")
            self.assertEqual(h_dev_ok.json()["rate_limit"]["backend"], "redis")
            self.assertEqual(h_dev_ok.json()["rate_limit"]["status"], "ready")

            # Dev with down Redis -> degraded (in-memory fallback)
            self.fake_server.unavailable = True
            h_dev_deg = dev_redis_client.get("/api/health")
            self.assertEqual(h_dev_deg.json()["status"], "degraded")
            self.assertEqual(h_dev_deg.json()["rate_limit"]["backend"], "memory")
            self.assertEqual(h_dev_deg.json()["rate_limit"]["status"], "degraded")
            self.assertNotIn("super_secret_redis_pw", h_dev_deg.text)
            self.assertNotIn("internal-redis", h_dev_deg.text)

        # 3. Prod healthy -> redis ready; Prod down -> unavailable + degraded, never leaks URL/secrets
        self.fake_server.unavailable = False
        prod_client = self._build_client(self.prod_settings)
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            h_prod_ok = prod_client.get("/api/health")
            self.assertEqual(h_prod_ok.status_code, 200)
            self.assertEqual(h_prod_ok.json()["status"], "ok")
            self.assertEqual(h_prod_ok.json()["rate_limit"]["backend"], "redis")
            self.assertEqual(h_prod_ok.json()["rate_limit"]["status"], "ready")

            # Health checks must NOT consume endpoint rate-limit quota
            evals_before = self.fake_server.eval_calls
            for _ in range(6):
                self.assertEqual(prod_client.get("/api/health").status_code, 200)
            self.assertEqual(self.fake_server.eval_calls, evals_before)

            self.fake_server.unavailable = True
            h_prod_down = prod_client.get("/api/health")
            self.assertEqual(h_prod_down.status_code, 200)
            self.assertEqual(h_prod_down.json()["status"], "degraded")
            self.assertEqual(h_prod_down.json()["rate_limit"]["backend"], "redis")
            self.assertEqual(h_prod_down.json()["rate_limit"]["status"], "unavailable")
            self.assertNotIn("super_secret_redis_pw", h_prod_down.text)
            self.assertNotIn("internal-redis", h_prod_down.text)

        # Health check caching avoids excessive Redis PINGs when TTL > 0
        cached_prod = self.prod_settings.model_copy(update={"redis_health_cache_ttl_seconds": 10.0})
        cached_client = self._build_client(cached_prod)
        rate_limiter.reset()
        self.fake_server.unavailable = False
        pings_before = self.fake_server.ping_calls
        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            for _ in range(5):
                self.assertEqual(cached_client.get("/api/health").status_code, 200)
        self.assertEqual(self.fake_server.ping_calls - pings_before, 1)

    def test_ip_based_rate_limiting_ignores_spoofed_headers_and_fails_closed_in_prod(self) -> None:
        mini_app = FastAPI()
        ip_dep = enforce_ip_rate_limit("public:test", lambda s: s.rate_limit_read_per_minute)
        active_settings = self.prod_settings.model_copy(update={"rate_limit_read_per_minute": 2})
        mini_app.dependency_overrides[get_settings] = lambda: active_settings

        @mini_app.get("/ip-limited")
        def ip_limited(_ip: str = Depends(ip_dep)) -> dict:
            return {"ok": True}

        c_ip1 = TestClient(mini_app, client=("192.0.2.10", 1234))
        c_ip2 = TestClient(mini_app, client=("192.0.2.20", 1234))

        with patch.object(rate_limiter._redis, "get_client", return_value=self.fake_client):
            # Spoofing X-Forwarded-For from same socket IP still hits the same IP counter
            self.assertEqual(
                c_ip1.get("/ip-limited", headers={"X-Forwarded-For": "1.1.1.1"}).status_code,
                200,
            )
            self.assertEqual(
                c_ip1.get("/ip-limited", headers={"X-Forwarded-For": "2.2.2.2"}).status_code,
                200,
            )
            blocked = c_ip1.get("/ip-limited", headers={"X-Forwarded-For": "3.3.3.3"})
            self.assertEqual(blocked.status_code, 429)
            self.assertIn("Retry-After", blocked.headers)

            # Distinct socket IP has its own quota
            self.assertEqual(c_ip2.get("/ip-limited").status_code, 200)

            # Redis outage on IP-limited endpoint in prod returns 503
            self.fake_server.unavailable = True
            self.assertEqual(c_ip2.get("/ip-limited").status_code, 503)

    def test_existing_endpoint_policy_defaults_and_lifespan_pool_cleanup(self) -> None:
        defaults = Settings(_env_file=None, environment="development")
        self.assertTrue(defaults.rate_limit_enabled)
        self.assertEqual(defaults.rate_limit_upload_per_minute, 30)
        self.assertEqual(defaults.rate_limit_analyze_per_minute, 20)
        self.assertEqual(defaults.rate_limit_read_per_minute, 120)
        self.assertEqual(defaults.rate_limit_drive_detect_per_minute, 360)
        self.assertEqual(defaults.rate_limit_drive_events_per_minute, 120)
        self.assertEqual(defaults.rate_limit_delete_per_minute, 60)

        with (
            patch("app.main.init_rate_limiter") as mock_init,
            patch("app.main.close_rate_limiter") as mock_close,
        ):
            prod_app = create_app(self.prod_settings)
            with TestClient(prod_app):
                mock_init.assert_called_once()
            mock_close.assert_called_once()


if __name__ == "__main__":
    unittest.main(verbosity=2)
