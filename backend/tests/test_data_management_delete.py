"""Isolated security & file-cleanup tests for DELETE inspection and Drive hazard endpoints."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
import tempfile
import unittest

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import DriveHazardEvent, InspectionRecord, UploadRecord


class DataManagementDeleteApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_delete.db"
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

        self.test_settings = Settings(
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=BACKEND_ROOT / "models",
            model_weights_path=BACKEND_ROOT / "models" / "roadguard_yolo.pt",
        )

        self.user_alpha = AuthenticatedUser(
            uid="delete-uid-alpha",
            email="alpha@roadguard.ai",
            email_verified=True,
        )
        self.user_beta = AuthenticatedUser(
            uid="delete-uid-beta",
            email="beta@roadguard.ai",
            email_verified=True,
        )
        self.active_user = self.user_alpha

        app.dependency_overrides[get_settings] = lambda: self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: self.active_user
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _seed_inspection(
        self,
        *,
        db,
        user_uid: str | None,
        upload_id: str,
        inspection_id: str,
        orig_path: Path | None = None,
        ann_path: Path | None = None,
        create_files: bool = True,
    ) -> tuple[Path, Path]:
        now = datetime.now(timezone.utc)
        resolved_orig = orig_path or (self.upload_dir / f"{upload_id}.jpg")
        resolved_ann = ann_path or (self.annotated_dir / f"{upload_id}_annotated.jpg")
        if create_files:
            resolved_orig.parent.mkdir(parents=True, exist_ok=True)
            resolved_ann.parent.mkdir(parents=True, exist_ok=True)
            resolved_orig.write_bytes(b"fake-orig-jpeg")
            resolved_ann.write_bytes(b"fake-ann-jpeg")

        db.add(
            UploadRecord(
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename="road_frame.jpg",
                stored_filename=resolved_orig.name,
                stored_path=str(resolved_orig),
                content_type="image/jpeg",
                size_bytes=14,
                image_width=640,
                image_height=360,
                uploaded_at=now,
                created_at=now,
            )
        )
        db.add(
            InspectionRecord(
                inspection_id=inspection_id,
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename="road_frame.jpg",
                stored_image_path=str(resolved_orig),
                annotated_image_path=str(resolved_ann),
                analyzed_at=now,
                model_name="roadguard_yolo.pt",
                confidence_threshold=0.25,
                inference_time_ms=15.0,
                image_width=640,
                image_height=360,
                total_detections=1,
                risk_score=65.0,
                severity_level="HIGH",
                damage_summary="1 pothole",
                recommendation="Review.",
                is_heuristic=True,
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 1,
                },
                class_breakdown={},
                reasoning=["Test"],
                detections=[{"class_id": 3, "class_name": "pothole", "confidence": 0.85}],
            )
        )
        return resolved_orig, resolved_ann

    def test_delete_requires_authentication(self) -> None:
        app.dependency_overrides.pop(get_current_user, None)
        r_insp = self.client.delete("/api/inspections/INSP-000000000001")
        self.assertEqual(r_insp.status_code, 401)
        r_drv = self.client.delete("/api/drive/events/HAZ-000000000001")
        self.assertEqual(r_drv.status_code, 401)

    def test_delete_inspection_ownership_cleanup_and_validation(self) -> None:
        with self.TestSessionLocal() as db:
            orig_a, ann_a = self._seed_inspection(
                db=db,
                user_uid=self.user_alpha.uid,
                upload_id="UPL-AAAA00000001",
                inspection_id="INSP-AAAA00000001",
            )
            orig_legacy, ann_legacy = self._seed_inspection(
                db=db,
                user_uid=None,
                upload_id="UPL-999900000001",
                inspection_id="INSP-999900000001",
            )
            db.commit()

        # Cross-user delete must fail with 404 and leave files intact
        self.active_user = self.user_beta
        cross_resp = self.client.delete("/api/inspections/INSP-AAAA00000001")
        self.assertEqual(cross_resp.status_code, 404)
        self.assertTrue(orig_a.is_file())
        self.assertTrue(ann_a.is_file())

        # Legacy unowned record cannot be deleted by authenticated users
        legacy_resp = self.client.delete("/api/inspections/INSP-999900000001")
        self.assertEqual(legacy_resp.status_code, 404)
        self.assertTrue(orig_legacy.is_file())

        # Invalid & nonexistent IDs handled cleanly
        self.active_user = self.user_alpha
        bad_fmt = self.client.delete("/api/inspections/bad$id")
        self.assertEqual(bad_fmt.status_code, 400)
        missing = self.client.delete("/api/inspections/INSP-000000000000")
        self.assertEqual(missing.status_code, 404)

        # Owner delete removes DB rows + unreferenced disk files
        ok_resp = self.client.delete("/api/inspections/INSP-AAAA00000001")
        self.assertEqual(ok_resp.status_code, 200)
        body = ok_resp.json()
        self.assertTrue(body["deleted"])
        self.assertEqual(body["inspection_id"], "INSP-AAAA00000001")
        self.assertEqual(body["files_removed"], 2)
        self.assertFalse(orig_a.is_file())
        self.assertFalse(ann_a.is_file())

        with self.TestSessionLocal() as db:
            self.assertIsNone(
                db.query(InspectionRecord)
                .filter(InspectionRecord.inspection_id == "INSP-AAAA00000001")
                .first()
            )
            self.assertIsNone(
                db.query(UploadRecord)
                .filter(UploadRecord.upload_id == "UPL-AAAA00000001")
                .first()
            )

        # Second delete returns 404
        repeat = self.client.delete("/api/inspections/INSP-AAAA00000001")
        self.assertEqual(repeat.status_code, 404)

    def test_delete_inspection_protects_shared_and_external_files(self) -> None:
        shared_orig = self.upload_dir / "UPL-BBBB00000002.jpg"
        outside_secret = self.tmp_root / "outside_secret.txt"
        outside_secret.write_text("must-never-be-deleted", encoding="utf-8")

        with self.TestSessionLocal() as db:
            # Alpha points to shared_orig AND an external path outside upload_dir
            self._seed_inspection(
                db=db,
                user_uid=self.user_alpha.uid,
                upload_id="UPL-BBBB00000001",
                inspection_id="INSP-BBBB00000001",
                orig_path=outside_secret,
                ann_path=self.annotated_dir / "UPL-BBBB00000001_annotated.jpg",
                create_files=True,
            )
            # Also seed an inspection referencing the same shared_orig under Beta
            _, ann_b = self._seed_inspection(
                db=db,
                user_uid=self.user_beta.uid,
                upload_id="UPL-BBBB00000002",
                inspection_id="INSP-BBBB00000002",
                orig_path=shared_orig,
                ann_path=self.annotated_dir / "UPL-BBBB00000002_annotated.jpg",
                create_files=True,
            )
            # Seed second record referencing shared_orig so shared protection triggers cleanly
            self._seed_inspection(
                db=db,
                user_uid=self.user_alpha.uid,
                upload_id="UPL-BBBB00000003",
                inspection_id="INSP-BBBB00000003",
                orig_path=shared_orig,
                ann_path=self.annotated_dir / "UPL-BBBB00000003_annotated.jpg",
                create_files=False,
            )
            db.commit()

        # Deleting Alpha INSP-BBBB00000001 must NOT touch outside_secret
        r_ext = self.client.delete("/api/inspections/INSP-BBBB00000001")
        self.assertEqual(r_ext.status_code, 200)
        self.assertTrue(outside_secret.is_file())

        # Deleting Alpha INSP-BBBB00000003 shares shared_orig with Beta -> must NOT delete shared_orig
        r_shared = self.client.delete("/api/inspections/INSP-BBBB00000003")
        self.assertEqual(r_shared.status_code, 200)
        self.assertTrue(shared_orig.is_file())
        self.assertTrue(ann_b.is_file())

    def test_delete_drive_event_ownership_and_validation(self) -> None:
        create_resp = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-DELTEST1",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.87,
                "severity_level": "HIGH",
                "risk_score": 81.0,
                "latitude": 12.9716,
                "longitude": 77.5946,
            },
        )
        self.assertEqual(create_resp.status_code, 201)
        event_id = create_resp.json()["event_id"]

        # Beta cannot delete Alpha's Drive event
        self.active_user = self.user_beta
        cross_del = self.client.delete(f"/api/drive/events/{event_id}")
        self.assertEqual(cross_del.status_code, 404)

        # Validation errors & missing
        self.active_user = self.user_alpha
        self.assertEqual(
            self.client.delete("/api/drive/events/bad!event").status_code,
            400,
        )
        self.assertEqual(
            self.client.delete("/api/drive/events/HAZ-000000000000").status_code,
            404,
        )

        # Owner deletes cleanly
        ok_del = self.client.delete(f"/api/drive/events/{event_id}")
        self.assertEqual(ok_del.status_code, 200)
        self.assertEqual(ok_del.json()["event_id"], event_id)
        self.assertTrue(ok_del.json()["deleted"])

        with self.TestSessionLocal() as db:
            self.assertIsNone(
                db.query(DriveHazardEvent)
                .filter(DriveHazardEvent.event_id == event_id)
                .first()
            )


if __name__ == "__main__":
    unittest.main()
