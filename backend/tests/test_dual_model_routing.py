"""Tests for two-model routing (Drive YOLOv8n vs. Photo YOLOv8s), caching, and fallback."""

from __future__ import annotations

from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.detection_service import DetectionService, clear_cached_model


def _build_valid_png(width: int = 32, height: int = 32) -> bytes:
    """Construct a decodable RGB PNG for dual-model inference tests."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    row = b"\x00" + (b"\x40\x45\x50" * width)
    compressed = zlib.compress(row * height)
    idat_crc = zlib.crc32(b"IDAT" + compressed) & 0xFFFFFFFF
    idat_chunk = struct.pack(">I", len(compressed)) + b"IDAT" + compressed + struct.pack(">I", idat_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + idat_chunk + iend_chunk


class _StubYoloModel:
    names = {
        0: "longitudinal_crack",
        1: "transverse_crack",
        2: "alligator_crack",
        3: "pothole",
    }

    def __init__(self, weights_path: str) -> None:
        self.weights_path = weights_path

    def predict(self, **_kwargs):
        return []


class DualModelRoutingTests(unittest.TestCase):
    def setUp(self) -> None:
        clear_cached_model()
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.models_dir = self.tmp_root / "models"
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.drive_weights = self.models_dir / "roadguard_yolo.pt"
        self.drive_weights.write_bytes(b"drive-yolov8n-weights")
        self.photo_weights = self.models_dir / "roadguard_yolo_photo.pt"

        self.sample_png_bytes = _build_valid_png()
        self.sample_image_path = self.upload_dir / "UPL-DUALMODEL01.png"
        self.sample_image_path.write_bytes(self.sample_png_bytes)
        self.annotated_out_path = self.annotated_dir / "UPL-DUALMODEL01_annotated.jpg"

    def tearDown(self) -> None:
        clear_cached_model()
        self._tmpdir.cleanup()

    def _make_settings(self, *, environment: str = "development", **extra) -> Settings:
        base = {
            "_env_file": None,
            "environment": environment,
            "models_dir": self.models_dir,
            "upload_dir": self.upload_dir,
            "annotated_dir": self.annotated_dir,
            "model_weights_path": self.drive_weights,
            "model_confidence_threshold": 0.25,
            "model_photo_confidence_threshold": 0.30,
        }
        base.update(extra)
        return Settings(**base)

    def test_photo_falls_back_to_drive_weights_and_default_threshold_when_absent(self) -> None:
        settings = self._make_settings()
        service = DetectionService(settings)

        status = service.get_model_status()
        self.assertTrue(status.configured)
        self.assertEqual(status.confidence_threshold, 0.25)
        self.assertEqual(status.photo_confidence_threshold, 0.25)
        self.assertEqual(status.photo_model_status, "fallback")

        with patch("ultralytics.YOLO", side_effect=lambda p: _StubYoloModel(p)):
            result = service.run_inference(
                image_path=self.sample_image_path,
                annotated_output_path=self.annotated_out_path,
            )
        self.assertEqual(result.model_weights, "roadguard_yolo.pt")
        self.assertEqual(result.confidence_threshold, 0.25)

    def test_photo_and_drive_route_distinct_models_and_stay_warm_in_cache(self) -> None:
        self.photo_weights.write_bytes(b"photo-yolov8s-weights")
        settings = self._make_settings()
        service = DetectionService(settings)

        status = service.get_model_status()
        self.assertEqual(status.photo_model_status, "dedicated")
        self.assertEqual(status.photo_confidence_threshold, 0.30)
        self.assertEqual(status.confidence_threshold, 0.25)

        loaded_paths: list[str] = []

        def _track_load(weights_path: str) -> _StubYoloModel:
            loaded_paths.append(Path(weights_path).name)
            return _StubYoloModel(weights_path)

        with patch("ultralytics.YOLO", side_effect=_track_load):
            photo_res_default = service.run_inference(
                image_path=self.sample_image_path,
                annotated_output_path=self.annotated_out_path,
            )
            drive_res = service.run_inference_on_bytes(image_bytes=self.sample_png_bytes)
            photo_res_override = service.run_inference(
                image_path=self.sample_image_path,
                annotated_output_path=self.annotated_out_path,
                confidence_threshold=0.15,
            )

        self.assertEqual(photo_res_default.model_weights, "roadguard_yolo_photo.pt")
        self.assertEqual(photo_res_default.confidence_threshold, 0.30)
        self.assertEqual(drive_res.model_weights, "roadguard_yolo.pt")
        self.assertEqual(drive_res.confidence_threshold, 0.25)
        self.assertEqual(photo_res_override.confidence_threshold, 0.15)
        # Both weights load once and stay cached without eviction when switching modes
        self.assertEqual(loaded_paths, ["roadguard_yolo_photo.pt", "roadguard_yolo.pt"])

    def test_explicit_missing_photo_weights_logs_warning_and_falls_back(self) -> None:
        missing_photo = self.models_dir / "custom_missing_photo.pt"
        settings = self._make_settings(model_photo_weights_path=missing_photo)
        service = DetectionService(settings)

        with self.assertLogs("roadguard.detection", level="WARNING") as logs:
            with patch("ultralytics.YOLO", side_effect=lambda p: _StubYoloModel(p)):
                result = service.run_inference(
                    image_path=self.sample_image_path,
                    annotated_output_path=self.annotated_out_path,
                )
        self.assertEqual(result.model_weights, "roadguard_yolo.pt")
        self.assertEqual(result.confidence_threshold, 0.25)
        self.assertTrue(any("falling back" in entry for entry in logs.output))

    def test_production_health_reports_photo_defaults_without_leaking_paths(self) -> None:
        self.photo_weights.write_bytes(b"photo-yolov8s-weights")
        prod_settings = self._make_settings(
            environment="production",
            cors_origins="https://app.roadguard.ai",
            firebase_project_id="roadguard-prod-123",
            firebase_check_revoked=True,
            drive_receipt_signing_secret="test-prod-receipt-signing-secret-32chars",
            redis_url="redis://localhost:6379/0",
        )
        prod_app = create_app(prod_settings)
        prod_app.dependency_overrides[get_settings] = lambda: prod_settings
        client = TestClient(prod_app)

        resp = client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["model"]["weights_path"], "configured")
        self.assertEqual(body["model"]["photo_model_status"], "dedicated")
        self.assertEqual(body["model"]["photo_confidence_threshold"], 0.30)
        self.assertNotIn("roadguard_yolo_photo.pt", resp.text)
        self.assertNotIn(str(self.tmp_root), resp.text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
