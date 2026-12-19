"""Security hardening tests for production configuration, headers, and error sanitization."""

from __future__ import annotations

from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import check_database_connection, configure_sqlite_engine, get_db, init_db
from app.main import create_app
from app.schemas.inspection import DetectionItem
from app.services.detection_service import DetectionService, InferenceResult, clear_cached_model


def _build_valid_png(width: int = 32, height: int = 32) -> bytes:
    """Construct a real decodable RGB PNG (IHDR + IDAT + IEND) for OpenCV and upload validation."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)

    # One filter byte (0) + RGB triplets per scanline
    row = b"\x00" + (b"\x40\x45\x50" * width)
    compressed = zlib.compress(row * height)
    idat_crc = zlib.crc32(b"IDAT" + compressed) & 0xFFFFFFFF
    idat_chunk = struct.pack(">I", len(compressed)) + b"IDAT" + compressed + struct.pack(">I", idat_crc)

    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + idat_chunk + iend_chunk


class ProductionConfigurationSecurityTests(unittest.TestCase):
    def test_production_rejects_wildcard_empty_or_invalid_cors_origins(self) -> None:
        invalid_cors_values = [
            "*",
            "https://app.roadguard.ai,*",
            "https://*.roadguard.ai",
            "",
            "   ",
            "ftp://app.roadguard.ai",
            "https://app.roadguard.ai/some/path",
        ]
        for bad_cors in invalid_cors_values:
            with self.subTest(cors_origins=bad_cors):
                with self.assertRaises(ValidationError):
                    Settings(
                        _env_file=None,
                        environment="production",
                        firebase_project_id="roadguard-prod-123",
                        cors_origins=bad_cors,
                        drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                        redis_url="redis://localhost:6379/0",
                    )

    def test_production_requires_valid_firebase_security_configuration(self) -> None:
        with patch.dict("os.environ", {"GOOGLE_APPLICATION_CREDENTIALS": ""}, clear=False):
            with self.assertRaises(ValidationError):
                Settings(
                    _env_file=None,
                    environment="production",
                    cors_origins="https://app.roadguard.ai",
                    drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                    redis_url="redis://localhost:6379/0",
                )

            with self.assertRaises(ValidationError):
                Settings(
                    _env_file=None,
                    environment="production",
                    firebase_project_id="your-firebase-project-id",
                    cors_origins="https://app.roadguard.ai",
                    drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                    redis_url="redis://localhost:6379/0",
                )

            with self.assertRaises(ValidationError):
                Settings(
                    _env_file=None,
                    environment="production",
                    firebase_credentials_json="{not-valid-json",
                    cors_origins="https://app.roadguard.ai",
                    drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                    redis_url="redis://localhost:6379/0",
                )

            with self.assertRaises(ValidationError):
                Settings(
                    _env_file=None,
                    environment="production",
                    firebase_credentials_path=Path("nonexistent-service-account.json"),
                    cors_origins="https://app.roadguard.ai",
                    drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
                    redis_url="redis://localhost:6379/0",
                )

    def test_invalid_environment_name_fails_safely(self) -> None:
        with self.assertRaises(ValidationError):
            Settings(_env_file=None, environment="producton")

        prod = Settings(
            _env_file=None,
            environment="PROD",
            firebase_project_id="roadguard-prod-123",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        self.assertEqual(prod.environment, "production")
        self.assertTrue(prod.is_production)


class SecurityHardeningApiTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_cached_model()
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "secret_uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = self.tmp_root / "secret_models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.missing_weights = self.models_dir / "roadguard_yolo.pt"

        self.db_path = self.tmp_root / "test_security.db"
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

        self.dev_settings = Settings(
            _env_file=None,
            environment="development",
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=self.models_dir,
            model_weights_path=self.missing_weights,
            firebase_project_id="roadguard-dev-test",
            cors_origins="http://localhost:5173",
        )
        self.prod_settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=self.models_dir,
            model_weights_path=self.missing_weights,
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        fake_redis = type("_FakeRedis", (), {"ping": lambda _s: True, "eval": lambda _s, *_a: [1, 0]})()
        redis_patcher = patch.object(rate_limiter._redis, "get_client", return_value=fake_redis)
        redis_patcher.start()
        self.addCleanup(redis_patcher.stop)

    def tearDown(self) -> None:
        clear_cached_model()
        rate_limiter.reset()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _build_client(self, settings_obj: Settings, *, authenticated: bool = True) -> TestClient:
        test_app = create_app(settings_obj)

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        test_app.dependency_overrides[get_db] = override_get_db
        if authenticated:
            test_app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
                uid="sec-test-uid",
                email="sec@roadguard.ai",
                email_verified=True,
            )
        return TestClient(test_app)

    def test_development_exposes_docs_and_production_disables_docs_and_enforces_cors(self) -> None:
        dev_client = self._build_client(self.dev_settings, authenticated=False)
        for doc_path in ("/docs", "/redoc", "/openapi.json"):
            resp = dev_client.get(doc_path)
            self.assertEqual(resp.status_code, 200, msg=f"Dev expected 200 for {doc_path}")

        prod_client = self._build_client(self.prod_settings, authenticated=False)
        for doc_path in ("/docs", "/redoc", "/openapi.json"):
            resp = prod_client.get(doc_path)
            self.assertEqual(resp.status_code, 404, msg=f"Prod expected 404 for {doc_path}")

        allowed_preflight = prod_client.options(
            "/api/inspections",
            headers={
                "Origin": "https://app.roadguard.ai",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertEqual(
            allowed_preflight.headers.get("access-control-allow-origin"),
            "https://app.roadguard.ai",
        )
        self.assertIn("strict-transport-security", allowed_preflight.headers)

        disallowed_preflight = prod_client.options(
            "/api/inspections",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertIsNone(disallowed_preflight.headers.get("access-control-allow-origin"))

    def test_production_health_masks_filesystem_paths_even_when_weights_missing(self) -> None:
        prod_client = self._build_client(self.prod_settings, authenticated=False)
        resp_missing = prod_client.get("/api/health")
        self.assertEqual(resp_missing.status_code, 200)
        payload_missing = resp_missing.json()
        raw_missing = resp_missing.text

        self.assertEqual(payload_missing["model"]["weights_path"], "not_configured")
        self.assertEqual(payload_missing["storage"]["upload_dir"], "configured")
        self.assertEqual(payload_missing["storage"]["models_dir"], "configured")
        self.assertNotIn(str(self.tmp_root), raw_missing)
        self.assertNotIn("secret_models", raw_missing)
        self.assertNotIn("secret_uploads", raw_missing)
        self.assertNotIn("roadguard_yolo.pt", raw_missing)

        # Also check when weights file exists
        self.missing_weights.write_bytes(b"placeholder")
        resp_present = prod_client.get("/api/health")
        self.assertEqual(resp_present.status_code, 200)
        payload_present = resp_present.json()
        self.assertEqual(payload_present["model"]["weights_path"], "configured")
        self.assertNotIn(str(self.tmp_root), resp_present.text)
        self.assertNotIn("roadguard_yolo.pt", resp_present.text)

    def test_health_endpoint_does_not_leak_database_exception_details(self) -> None:
        secret_db_err = OperationalError(
            "SELECT 1",
            {},
            RuntimeError("password=supersecret_db_pass host=/var/private/prod.db"),
        )
        with patch("app.db.session.engine.connect", side_effect=secret_db_err):
            db_ok, msg = check_database_connection()
            self.assertFalse(db_ok)
            self.assertNotIn("supersecret_db_pass", msg)
            self.assertNotIn("/var/private/prod.db", msg)

            for client in (
                self._build_client(self.dev_settings, authenticated=False),
                self._build_client(self.prod_settings, authenticated=False),
            ):
                resp = client.get("/api/health")
                self.assertEqual(resp.status_code, 200)
                body = resp.json()
                self.assertEqual(body["status"], "degraded")
                self.assertEqual(body["database"]["status"], "error")
                self.assertNotIn("supersecret_db_pass", resp.text)
                self.assertNotIn("/var/private/prod.db", resp.text)
                self.assertNotIn("OperationalError", resp.text)

    def test_model_missing_and_load_errors_do_not_expose_weights_paths(self) -> None:
        prod_client = self._build_client(self.prod_settings, authenticated=True)

        # Upload sample first
        up_resp = prod_client.post(
            "/api/inspections/upload",
            files={"file": ("sample.png", _build_valid_png(), "image/png")},
        )
        self.assertEqual(up_resp.status_code, 201)
        upload_id = up_resp.json()["upload_id"]

        # 1. Missing weights -> 503 without leaking weights path
        an_missing = prod_client.post(
            "/api/inspections/analyze",
            json={"upload_id": upload_id},
        )
        self.assertEqual(an_missing.status_code, 503)
        self.assertNotIn(str(self.missing_weights), an_missing.text)
        self.assertNotIn("secret_models", an_missing.text)

        drv_missing = prod_client.post(
            "/api/drive/detect",
            files={"file": ("frame.png", _build_valid_png(), "image/png")},
        )
        self.assertEqual(drv_missing.status_code, 503)
        self.assertNotIn(str(self.missing_weights), drv_missing.text)
        self.assertNotIn("secret_models", drv_missing.text)

        # 2. Weights load failure -> 500 without leaking raw exception or weights path
        self.missing_weights.write_bytes(b"corrupted-weights-bytes")
        with patch(
            "ultralytics.YOLO",
            side_effect=RuntimeError(f"Unpickling failed for {self.missing_weights}"),
        ):
            an_corrupt = prod_client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id},
            )
            self.assertEqual(an_corrupt.status_code, 500)
            self.assertIn("AI detection model", an_corrupt.json()["detail"])
            self.assertNotIn(str(self.missing_weights), an_corrupt.text)
            self.assertNotIn("Unpickling failed", an_corrupt.text)

            drv_corrupt = prod_client.post(
                "/api/drive/detect",
                files={"file": ("frame.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(drv_corrupt.status_code, 500)
            self.assertIn("AI detection model", drv_corrupt.json()["detail"])
            self.assertNotIn(str(self.missing_weights), drv_corrupt.text)
            self.assertNotIn("Unpickling failed", drv_corrupt.text)

    def test_inference_and_unhandled_failures_mask_stack_traces_and_paths_and_log_safely(self) -> None:
        prod_client = self._build_client(self.prod_settings, authenticated=True)
        up_resp = prod_client.post(
            "/api/inspections/upload",
            files={"file": ("sample.png", _build_valid_png(), "image/png")},
        )
        self.assertEqual(up_resp.status_code, 201)
        upload_id = up_resp.json()["upload_id"]

        class _BrokenModel:
            names = {
                0: "longitudinal_crack",
                1: "transverse_crack",
                2: "alligator_crack",
                3: "pothole",
            }

            def predict(self, **_kwargs):
                raise RuntimeError("Traceback (most recent call last): /internal/cuda_kernel.cu")

        self.missing_weights.write_bytes(b"mock-weights-v1")
        with (
            patch("ultralytics.YOLO", return_value=_BrokenModel()),
            self.assertLogs("roadguard.detection", level="ERROR") as det_logs,
        ):
            an_err = prod_client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id},
            )
            self.assertEqual(an_err.status_code, 500)
            self.assertNotIn("Traceback", an_err.text)
            self.assertNotIn("cuda_kernel.cu", an_err.text)
            self.assertNotIn(str(self.tmp_root), an_err.text)
            self.assertIn("AI model inference failed", an_err.json()["detail"])

            drv_err = prod_client.post(
                "/api/drive/detect",
                files={"file": ("frame.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(drv_err.status_code, 500)
            self.assertNotIn("Traceback", drv_err.text)
            self.assertNotIn("cuda_kernel.cu", drv_err.text)
            self.assertIn("AI model inference failed", drv_err.json()["detail"])

        self.assertTrue(any("YOLO prediction failed" in entry for entry in det_logs.output))

        # Annotation write failure does not expose annotated output filesystem path
        with patch("cv2.imwrite", return_value=False):
            class _EmptyModel:
                names = _BrokenModel.names

                def predict(self, **_kwargs):
                    return []

            clear_cached_model()
            with patch("ultralytics.YOLO", return_value=_EmptyModel()):
                write_err = prod_client.post(
                    "/api/inspections/analyze",
                    json={"upload_id": upload_id},
                )
            self.assertEqual(write_err.status_code, 500)
            self.assertNotIn(str(self.annotated_dir), write_err.text)
            self.assertNotIn("_annotated.jpg", write_err.text)

        # Unhandled backend exceptions return generic 500 and never log auth bearer tokens
        # Use raise_server_exceptions=False to observe the production ASGI error handler response.
        non_raising_client = TestClient(prod_client.app, raise_server_exceptions=False)
        fake_secret_token = "SECRET-FIREBASE-JWT-TOKEN-DO-NOT-LOG"
        with (
            patch(
                "app.api.routes.analytics.get_user_analytics_summary",
                side_effect=RuntimeError("select * from internal_secret_table failed"),
            ),
            self.assertLogs("roadguard.api", level="ERROR") as api_logs,
        ):
            unhandled = non_raising_client.get(
                "/api/analytics/summary",
                headers={"Authorization": f"Bearer {fake_secret_token}"},
            )
            self.assertEqual(unhandled.status_code, 500)
            self.assertEqual(
                unhandled.json()["detail"],
                "An unexpected internal server error occurred.",
            )
            self.assertNotIn("internal_secret_table", unhandled.text)

        combined_logs = "\n".join(api_logs.output)
        self.assertIn("/api/analytics/summary", combined_logs)
        self.assertNotIn(fake_secret_token, combined_logs)

    def test_expected_validation_and_authenticated_flows_work_under_production_config(self) -> None:
        prod_client = self._build_client(self.prod_settings, authenticated=True)

        # Validation errors must remain 400/422, never masked as 500
        bad_analyze = prod_client.post(
            "/api/inspections/analyze",
            json={"upload_id": "invalid-id"},
        )
        self.assertEqual(bad_analyze.status_code, 422)

        bad_drive_event = prod_client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-SEC001",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.9,
                "severity_level": "HIGH",
                "risk_score": 80.0,
                "latitude": 12.9716,
            },
        )
        self.assertEqual(bad_drive_event.status_code, 422)

        # Normal authenticated upload + analyze + history + analytics works in production mode
        def fake_inference(
            _self: DetectionService,
            *,
            image_path: Path,
            annotated_output_path: Path,
            confidence_threshold: float | None = None,
        ) -> InferenceResult:
            annotated_output_path.parent.mkdir(parents=True, exist_ok=True)
            annotated_output_path.write_bytes(b"\xff\xd8\xff\xe0MOCK\xff\xd9")
            return InferenceResult(
                model_weights="roadguard_yolo.pt",
                confidence_threshold=confidence_threshold or 0.25,
                image_width=320,
                image_height=240,
                detections=[
                    DetectionItem(
                        class_id=3,
                        class_name="pothole",
                        confidence=0.88,
                        bbox_xyxy=[40.0, 40.0, 140.0, 140.0],
                        bbox_normalized=[0.28, 0.37, 0.31, 0.42],
                    )
                ],
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 1,
                },
                inference_time_ms=14.0,
            )

        with patch.object(DetectionService, "run_inference", fake_inference):
            up = prod_client.post(
                "/api/inspections/upload",
                files={"file": ("prod_road.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(up.status_code, 201)
            an = prod_client.post(
                "/api/inspections/analyze",
                json={"upload_id": up.json()["upload_id"]},
            )
            self.assertEqual(an.status_code, 200)
            self.assertTrue(an.json()["persisted"])

        history = prod_client.get("/api/inspections")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(history.json()["total"], 1)

        summary = prod_client.get("/api/analytics/summary")
        self.assertEqual(summary.status_code, 200)
        self.assertEqual(summary.json()["total_inspections"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
