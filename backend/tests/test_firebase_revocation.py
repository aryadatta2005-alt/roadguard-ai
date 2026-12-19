"""Focused security tests for Firebase token revocation verification."""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from firebase_admin import auth as firebase_auth
from firebase_admin import exceptions as firebase_exceptions
from google.auth import exceptions as google_auth_exceptions
from pydantic import ValidationError
import requests
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings
from app.core.firebase_auth import verify_firebase_id_token
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import create_app


class FirebaseRevocationConfigTests(unittest.TestCase):
    def test_production_enforces_revocation_checking_and_blocks_opt_out(self) -> None:
        prod_default = Settings(
            _env_file=None,
            environment="production",
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        self.assertTrue(prod_default.firebase_check_revoked)
        self.assertTrue(prod_default.effective_firebase_check_revoked)

        # Even if an internal caller toggles the field after construction, effective check stays True.
        prod_default.firebase_check_revoked = False
        self.assertTrue(prod_default.effective_firebase_check_revoked)

        with self.assertRaises(ValidationError):
            Settings(
                _env_file=None,
                environment="production",
                firebase_project_id="roadguard-prod-test",
                cors_origins="https://app.roadguard.ai",
                firebase_check_revoked=False,
                drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                redis_url="redis://localhost:6379/0",
            )

    def test_development_preserves_backward_compatible_defaults(self) -> None:
        dev_settings = Settings(
            _env_file=None,
            environment="development",
            firebase_project_id="roadguard-dev-test",
        )
        self.assertFalse(dev_settings.firebase_check_revoked)
        self.assertFalse(dev_settings.effective_firebase_check_revoked)

        dev_revocation_enabled = Settings(
            _env_file=None,
            environment="development",
            firebase_project_id="roadguard-dev-test",
            firebase_check_revoked=True,
        )
        self.assertTrue(dev_revocation_enabled.effective_firebase_check_revoked)


class FirebaseRevocationVerificationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "test_revocation.db"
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

        self.prod_settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        fake_redis = type("_FakeRedis", (), {"ping": lambda _s: True, "eval": lambda _s, *_a: [1, 0]})()
        redis_patcher = patch.object(rate_limiter._redis, "get_client", return_value=fake_redis)
        redis_patcher.start()
        self.addCleanup(redis_patcher.stop)
        self.dev_settings = Settings(
            _env_file=None,
            environment="development",
            database_url=self.db_url,
            firebase_project_id="roadguard-dev-test",
            cors_origins="http://localhost:5173",
        )
        self.prod_app = create_app(self.prod_settings)

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        self.prod_app.dependency_overrides[get_db] = override_get_db
        self.prod_client = TestClient(self.prod_app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        self.prod_app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def test_production_verifies_valid_non_revoked_token_once_with_check_revoked_true(self) -> None:
        fake_app = MagicMock()

        def fake_verify(token: str, app=None, check_revoked: bool = False):
            self.assertEqual(token, "valid-prod-jwt")
            self.assertIs(app, fake_app)
            self.assertTrue(check_revoked)
            return {
                "uid": "uid-prod-1",
                "email": "operator@roadguard.ai",
                "email_verified": True,
                "name": "Road Operator",
            }

        with (
            patch("app.core.firebase_auth._get_firebase_app", return_value=fake_app),
            patch(
                "app.core.firebase_auth.firebase_auth.verify_id_token",
                side_effect=fake_verify,
            ) as mock_verify,
            patch(
                "app.core.firebase_auth.google_id_token.verify_firebase_token"
            ) as mock_public_verify,
        ):
            resp = self.prod_client.get(
                "/api/reports",
                headers={"Authorization": "Bearer valid-prod-jwt"},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(mock_verify.call_count, 1)
        mock_public_verify.assert_not_called()

    def test_production_rejects_invalid_expired_revoked_and_disabled_tokens_with_401(self) -> None:
        fake_app = MagicMock()
        cases = [
            ("invalid-jwt", firebase_auth.InvalidIdTokenError("secret_internal_invalid_detail")),
            ("expired-jwt", firebase_auth.ExpiredIdTokenError("secret_expired_detail", cause=None)),
            ("revoked-jwt", firebase_auth.RevokedIdTokenError("secret_revoked_detail")),
            ("disabled-jwt", firebase_auth.UserDisabledError("secret_disabled_uid_123")),
            ("deleted-jwt", firebase_auth.UserNotFoundError("secret_deleted_uid_456")),
        ]

        for token_value, raised_exc in cases:
            with self.subTest(token=token_value):
                with (
                    patch("app.core.firebase_auth._get_firebase_app", return_value=fake_app),
                    patch(
                        "app.core.firebase_auth.firebase_auth.verify_id_token",
                        side_effect=raised_exc,
                    ) as mock_verify,
                ):
                    resp = self.prod_client.get(
                        "/api/analytics/summary",
                        headers={"Authorization": f"Bearer {token_value}"},
                    )

                self.assertEqual(resp.status_code, 401)
                self.assertEqual(resp.headers.get("www-authenticate"), "Bearer")
                self.assertTrue(mock_verify.call_args.kwargs.get("check_revoked"))
                self.assertNotIn(token_value, resp.text)
                self.assertNotIn("secret_", resp.text)

    def test_production_fails_safely_on_firebase_admin_or_network_failures(self) -> None:
        fake_app = MagicMock()
        admin_failures = [
            firebase_auth.CertificateFetchError("cert fetch internal url", cause=None),
            firebase_exceptions.UnavailableError("internal google rpc outage"),
            firebase_auth.InsufficientPermissionError(
                "service-account missing IAM role",
                cause=None,
                http_response=None,
            ),
            google_auth_exceptions.DefaultCredentialsError("ADC file /var/secrets/adc.json missing"),
            requests.exceptions.ConnectionError("https://identitytoolkit.googleapis.com timeout"),
        ]

        secret_token = "SECRET-JWT-TOKEN-SHOULD-NOT-APPEAR"
        for failure in admin_failures:
            with self.subTest(error_type=type(failure).__name__):
                with (
                    patch("app.core.firebase_auth._get_firebase_app", return_value=fake_app),
                    patch(
                        "app.core.firebase_auth.firebase_auth.verify_id_token",
                        side_effect=failure,
                    ),
                    self.assertLogs("roadguard.auth", level="WARNING") as auth_logs,
                ):
                    resp = self.prod_client.get(
                        "/api/inspections",
                        headers={"Authorization": f"Bearer {secret_token}"},
                    )

                self.assertEqual(resp.status_code, 503)
                self.assertNotIn("internal", resp.text.lower())
                self.assertNotIn("/var/secrets", resp.text)
                self.assertNotIn("identitytoolkit", resp.text)
                self.assertNotIn(secret_token, resp.text)
                joined_logs = "\n".join(auth_logs.output)
                self.assertNotIn(secret_token, joined_logs)
                self.assertNotIn("/var/secrets", joined_logs)

    def test_development_project_id_only_remains_compatible(self) -> None:
        with (
            patch.dict("os.environ", {"GOOGLE_APPLICATION_CREDENTIALS": ""}, clear=False),
            patch(
                "app.core.firebase_auth.google_id_token.verify_firebase_token",
                return_value={
                    "sub": "dev-uid-1",
                    "email": "dev@roadguard.ai",
                    "email_verified": True,
                    "name": "Dev Engineer",
                },
            ) as mock_public_verify,
            patch("app.core.firebase_auth.firebase_auth.verify_id_token") as mock_admin_verify,
        ):
            user = verify_firebase_id_token("dev-id-token", self.dev_settings)

        self.assertEqual(user.uid, "dev-uid-1")
        self.assertTrue(user.email_verified)
        self.assertEqual(mock_public_verify.call_count, 1)
        mock_admin_verify.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)
