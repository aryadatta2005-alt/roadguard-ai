"""Isolated unit and integration tests for Phase 5 Step 1 database foundation."""

from __future__ import annotations

from datetime import datetime, timezone
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import BACKEND_ROOT as CONFIG_BACKEND_ROOT, Settings
from app.db.session import Base, configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import InspectionRecord, UploadRecord


def _make_upload(upload_id: str = "UPL-AAA111BBB222") -> UploadRecord:
    return UploadRecord(
        upload_id=upload_id,
        original_filename="sector4_pothole.jpg",
        stored_filename=f"{upload_id}.jpg",
        stored_path=f"uploads/{upload_id}.jpg",
        content_type="image/jpeg",
        size_bytes=123456,
        image_width=1280,
        image_height=720,
        uploaded_at=datetime.now(timezone.utc),
    )


def _make_inspection(
    inspection_id: str = "INSP-111222333444",
    upload_id: str = "UPL-AAA111BBB222",
) -> InspectionRecord:
    return InspectionRecord(
        inspection_id=inspection_id,
        upload_id=upload_id,
        original_filename="sector4_pothole.jpg",
        stored_image_path=f"uploads/{upload_id}.jpg",
        annotated_image_path=f"uploads/annotated/{upload_id}_annotated.jpg",
        analyzed_at=datetime.now(timezone.utc),
        model_name="roadguard_yolo.pt",
        confidence_threshold=0.25,
        inference_time_ms=42.5,
        image_width=1280,
        image_height=720,
        total_detections=1,
        risk_score=56.9,
        severity_level="HIGH",
        damage_summary="1 detection(s): 1 pothole.",
        recommendation="Prioritize field inspection and surface patching review.",
        is_heuristic=True,
        class_counts={
            "longitudinal_crack": 0,
            "transverse_crack": 0,
            "alligator_crack": 0,
            "pothole": 1,
        },
        class_breakdown={
            "pothole": {"count": 1, "max_confidence": 0.85, "weighted_contribution": 56.9}
        },
        reasoning=["Primary driver: pothole."],
        detections=[
            {
                "class_id": 3,
                "class_name": "pothole",
                "confidence": 0.85,
                "bbox_xyxy": [10.0, 20.0, 110.0, 120.0],
                "bbox_normalized": [0.5, 0.5, 0.2, 0.2],
            }
        ],
    )


class DatabaseFoundationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "test_roadguard.db"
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

    def tearDown(self) -> None:
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def test_init_db_creates_expected_tables_and_is_idempotent(self) -> None:
        init_db(target_engine=self.test_engine)

        inspector = inspect(self.test_engine)
        table_names = set(inspector.get_table_names())
        self.assertIn("uploads", table_names)
        self.assertIn("inspections", table_names)

        # Insert row, then call init_db again and ensure data is preserved
        with self.TestSessionLocal() as session:
            session.add(_make_upload("UPL-000000000001"))
            session.commit()

        init_db(target_engine=self.test_engine)
        init_db(target_engine=self.test_engine)

        with self.TestSessionLocal() as session:
            count = session.query(UploadRecord).count()
            self.assertEqual(count, 1)

    def test_sqlite_pragmas_active(self) -> None:
        init_db(target_engine=self.test_engine)
        with self.test_engine.connect() as conn:
            fk = conn.execute(text("PRAGMA foreign_keys")).scalar_one()
            journal_mode = conn.execute(text("PRAGMA journal_mode")).scalar_one()
            busy_timeout = conn.execute(text("PRAGMA busy_timeout")).scalar_one()

        self.assertEqual(fk, 1)
        self.assertEqual(str(journal_mode).lower(), "wal")
        self.assertGreaterEqual(int(busy_timeout), 5000)

    def test_upload_to_inspection_relationship_and_unique_constraint(self) -> None:
        init_db(target_engine=self.test_engine)
        with self.TestSessionLocal() as session:
            upload = _make_upload("UPL-AAA111BBB222")
            inspection = _make_inspection("INSP-111222333444", "UPL-AAA111BBB222")
            session.add(upload)
            session.add(inspection)
            session.commit()
            session.refresh(upload)

            self.assertIsNotNone(upload.inspection)
            self.assertEqual(upload.inspection.inspection_id, "INSP-111222333444")
            self.assertEqual(inspection.upload.upload_id, "UPL-AAA111BBB222")

            # Duplicate inspection for the same upload_id must fail unique constraint
            duplicate = _make_inspection("INSP-999888777666", "UPL-AAA111BBB222")
            session.add(duplicate)
            with self.assertRaises(IntegrityError):
                session.commit()
            session.rollback()

    def test_foreign_key_enforcement_and_cascade(self) -> None:
        init_db(target_engine=self.test_engine)
        with self.TestSessionLocal() as session:
            orphan = _make_inspection("INSP-ORPHAN000001", "UPL-NONEXISTENT1")
            session.add(orphan)
            with self.assertRaises(IntegrityError):
                session.commit()
            session.rollback()

            # Deleting parent UploadRecord cascades to InspectionRecord
            upload = _make_upload("UPL-CASCADE00001")
            inspection = _make_inspection("INSP-CASCADE0001", "UPL-CASCADE00001")
            session.add_all([upload, inspection])
            session.commit()

            session.delete(upload)
            session.commit()
            self.assertEqual(session.query(InspectionRecord).count(), 0)

    def test_database_path_resolves_consistently_across_working_directories(self) -> None:
        expected_db_path = (CONFIG_BACKEND_ROOT / "roadguard.db").resolve()
        original_cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as other_dir:
            try:
                os.chdir(other_dir)
                s_default = Settings(database_url="sqlite:///./roadguard.db")
                s_plain = Settings(database_url="sqlite:///roadguard.db")
                self.assertEqual(s_default.resolved_sqlite_path, expected_db_path)
                self.assertEqual(s_plain.resolved_sqlite_path, expected_db_path)

                s_mem = Settings(database_url="sqlite:///:memory:")
                self.assertEqual(s_mem.database_url, "sqlite:///:memory:")
                self.assertIsNone(s_mem.resolved_sqlite_path)
            finally:
                os.chdir(original_cwd)

    def test_get_db_dependency_yields_and_closes_without_autocommit(self) -> None:
        init_db(target_engine=self.test_engine)
        with patch("app.db.session.SessionLocal", self.TestSessionLocal):
            gen = get_db()
            session = next(gen)
            with patch.object(session, "close", wraps=session.close) as close_spy:
                session.add(_make_upload("UPL-GETDB0000001"))
                # Exhaust generator cleanly without committing
                with self.assertRaises(StopIteration):
                    next(gen)
                close_spy.assert_called_once()

        # Uncommitted insert must not have been persisted
        with self.TestSessionLocal() as verify_session:
            self.assertEqual(verify_session.query(UploadRecord).count(), 0)


class HealthAndLifespanTests(unittest.TestCase):
    def test_health_endpoint_and_startup_tables(self) -> None:
        with TestClient(app) as client:
            response = client.get("/api/health")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["status"], "ok")
        self.assertEqual(payload["database"]["configured"], True)
        self.assertEqual(payload["database"]["dialect"], "sqlite")
        self.assertEqual(payload["database"]["status"], "ready")
        self.assertIn("model", payload)
        self.assertIn("storage", payload)

        # Confirm tables exist in the configured engine after lifespan startup
        from app.db.session import engine as app_engine

        table_names = set(inspect(app_engine).get_table_names())
        self.assertIn("uploads", table_names)
        self.assertIn("inspections", table_names)


if __name__ == "__main__":
    unittest.main(verbosity=2)
