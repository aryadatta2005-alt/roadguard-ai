"""Isolated tests for GET /api/analytics/summary real database aggregation and isolation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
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


class DashboardAnalyticsApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_analytics.db"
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

        self.active_user = AuthenticatedUser(
            uid="analytics-uid-alpha",
            email="alpha@roadguard.ai",
            email_verified=True,
        )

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
        idx: int,
        analyzed_at: datetime,
        severity_level: str,
        risk_score: float,
        class_counts: dict[str, int],
        detections: list[dict],
        lat: float | None = None,
        lng: float | None = None,
    ) -> str:
        upload_id = f"UPL-ANALYTIC{idx:04X}"
        inspection_id = f"INSP-ANALYT{idx:04X}"
        total_detections = sum(class_counts.values())

        db.add(
            UploadRecord(
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename=f"road_segment_{idx}.jpg",
                stored_filename=f"{upload_id}.jpg",
                stored_path=str(self.upload_dir / f"{upload_id}.jpg"),
                content_type="image/jpeg",
                size_bytes=1024,
                image_width=640,
                image_height=360,
                uploaded_at=analyzed_at,
                created_at=analyzed_at,
            )
        )
        db.add(
            InspectionRecord(
                inspection_id=inspection_id,
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename=f"road_segment_{idx}.jpg",
                stored_image_path=str(self.upload_dir / f"{upload_id}.jpg"),
                annotated_image_path=str(self.annotated_dir / f"{upload_id}_annotated.jpg"),
                analyzed_at=analyzed_at,
                model_name="roadguard_yolo.pt",
                confidence_threshold=0.25,
                inference_time_ms=21.5,
                image_width=640,
                image_height=360,
                total_detections=total_detections,
                risk_score=risk_score,
                severity_level=severity_level,
                damage_summary=f"Summary {idx}",
                recommendation="Inspect road segment.",
                is_heuristic=True,
                class_counts=class_counts,
                class_breakdown={},
                reasoning=["Seeded test reasoning"],
                detections=detections,
                latitude=lat,
                longitude=lng,
            )
        )
        return inspection_id

    def _seed_drive_event(
        self,
        *,
        db,
        user_uid: str,
        idx: int,
        detected_at: datetime,
        primary_class: str,
        peak_confidence: float,
        risk_score: float,
        risk_level: str | None,
        lat: float | None = None,
        lng: float | None = None,
    ) -> str:
        event_id = f"HAZ-ANALYT{idx:06X}"
        db.add(
            DriveHazardEvent(
                event_id=event_id,
                user_uid=user_uid,
                session_id="DRV-ANALYT001",
                primary_class=primary_class,
                hazard_classes=[primary_class],
                detection_count=1,
                peak_confidence=peak_confidence,
                severity_level="HIGH" if risk_score >= 60 else "LOW",
                risk_score=risk_score,
                risk_level=risk_level,
                consecutive_frames=2,
                latitude=lat,
                longitude=lng,
                detected_at=detected_at,
                created_at=detected_at,
            )
        )
        return event_id

    def test_requires_authentication(self) -> None:
        app.dependency_overrides.pop(get_current_user, None)
        resp = self.client.get("/api/analytics/summary")
        self.assertEqual(resp.status_code, 401)

    def test_empty_state_excludes_legacy_unowned_rows(self) -> None:
        base_time = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)
        with self.TestSessionLocal() as db:
            # Unowned legacy row (user_uid=None) must NEVER leak to users
            self._seed_inspection(
                db=db,
                user_uid=None,
                idx=1,
                analyzed_at=base_time,
                severity_level="CRITICAL",
                risk_score=91.0,
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 2,
                },
                detections=[{"confidence": 0.92}, {"confidence": 0.88}],
            )
            db.commit()

        resp = self.client.get("/api/analytics/summary")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertFalse(body["is_demo_data"])
        self.assertFalse(body["has_any_data"])
        self.assertEqual(body["total_inspections"], 0)
        self.assertEqual(body["total_drive_events"], 0)
        self.assertEqual(body["total_inspection_detections"], 0)
        self.assertEqual(body["high_risk_drive_events"], 0)
        self.assertIsNone(body["average_confidence"])
        self.assertEqual(body["confidence_sample_count"], 0)
        self.assertEqual(body["recent_activity"], [])
        self.assertEqual(body["priority_hazards"], [])

    def test_real_aggregation_and_strict_user_isolation(self) -> None:
        t0 = datetime(2026, 11, 30, 10, 0, tzinfo=timezone.utc)
        with self.TestSessionLocal() as db:
            # User Alpha: 3 inspections (CRITICAL, HIGH, LOW clean) + 3 Drive events
            insp_1 = self._seed_inspection(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=10,
                analyzed_at=t0 + timedelta(minutes=1),
                severity_level="CRITICAL",
                risk_score=86.5,
                class_counts={
                    "longitudinal_crack": 1,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 1,
                },
                detections=[{"confidence": 0.90}, {"confidence": 0.80}],
                lat=12.9716,
                lng=77.5946,
            )
            insp_2 = self._seed_inspection(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=11,
                analyzed_at=t0 + timedelta(minutes=3),
                severity_level="HIGH",
                risk_score=62.0,
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 1,
                    "alligator_crack": 0,
                    "pothole": 0,
                },
                detections=[{"confidence": 0.70}],
            )
            # Clean road inspection with 0 detections
            self._seed_inspection(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=12,
                analyzed_at=t0 + timedelta(minutes=5),
                severity_level="LOW",
                risk_score=0.0,
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 0,
                },
                detections=[],
            )

            drv_1 = self._seed_drive_event(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=20,
                detected_at=t0 + timedelta(minutes=2),
                primary_class="pothole",
                peak_confidence=0.80,
                risk_score=82.0,
                risk_level="HIGH",
                lat=12.972,
                lng=77.595,
            )
            drv_2 = self._seed_drive_event(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=21,
                detected_at=t0 + timedelta(minutes=4),
                primary_class="alligator_crack",
                peak_confidence=0.60,
                risk_score=52.0,
                risk_level="MODERATE",
            )
            # Legacy Drive event with risk_level=None (score=75 -> classified as HIGH)
            drv_3 = self._seed_drive_event(
                db=db,
                user_uid="analytics-uid-alpha",
                idx=22,
                detected_at=t0 + timedelta(minutes=6),
                primary_class="pothole",
                peak_confidence=0.90,
                risk_score=75.0,
                risk_level=None,
            )

            # User Beta: 1 inspection (must remain strictly isolated)
            beta_insp = self._seed_inspection(
                db=db,
                user_uid="analytics-uid-beta",
                idx=99,
                analyzed_at=t0 + timedelta(minutes=10),
                severity_level="MEDIUM",
                risk_score=34.0,
                class_counts={
                    "longitudinal_crack": 2,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 0,
                },
                detections=[{"confidence": 0.50}, {"confidence": 0.50}],
            )
            db.commit()

        # Even if User Alpha passes ?user_uid=analytics-uid-beta, backend ignores it
        resp_a = self.client.get("/api/analytics/summary?user_uid=analytics-uid-beta")
        self.assertEqual(resp_a.status_code, 200)
        a = resp_a.json()

        self.assertTrue(a["has_any_data"])
        self.assertFalse(a["is_demo_data"])
        self.assertEqual(a["total_inspections"], 3)
        self.assertEqual(a["total_drive_events"], 3)
        self.assertEqual(a["total_inspection_detections"], 3)
        self.assertEqual(a["high_risk_drive_events"], 2)  # drv_1 + drv_3
        self.assertEqual(a["high_or_critical_inspections"], 2)  # insp_1 + insp_2
        self.assertEqual(a["total_high_risk_hazards"], 4)

        # Confidence samples: [0.90, 0.80, 0.70, 0.80, 0.60, 0.90] => avg = 4.7 / 6 = 0.7833
        self.assertEqual(a["confidence_sample_count"], 6)
        self.assertAlmostEqual(a["average_confidence"], 0.7833, places=4)

        self.assertEqual(
            a["inspection_severity_distribution"],
            {"LOW": 1, "MEDIUM": 0, "HIGH": 1, "CRITICAL": 1},
        )
        self.assertEqual(
            a["drive_risk_distribution"],
            {"LOW": 0, "MODERATE": 1, "HIGH": 2},
        )

        by_class = {
            item["class_name"]: item for item in a["hazard_class_distribution"]
        }
        self.assertEqual(by_class["pothole"]["inspection_count"], 1)
        self.assertEqual(by_class["pothole"]["drive_event_count"], 2)
        self.assertEqual(by_class["pothole"]["total_count"], 3)
        self.assertEqual(by_class["alligator_crack"]["drive_event_count"], 1)

        # 5 most recent combined activities (sorted newest first, drv_3 at t0+6 down to drv_1 at t0+2)
        self.assertEqual(len(a["recent_activity"]), 5)
        recent_ids = [item["id"] for item in a["recent_activity"]]
        self.assertEqual(recent_ids[0], drv_3)
        self.assertEqual(recent_ids[-1], drv_1)
        self.assertNotIn(insp_1, recent_ids)  # 6th oldest excluded
        self.assertNotIn(beta_insp, recent_ids)

        # Highest priority excludes zero-detection inspection and sorts by risk_score desc
        priority_ids = [item["id"] for item in a["priority_hazards"]]
        self.assertEqual(priority_ids, [insp_1, drv_1, drv_3, insp_2, drv_2])

        # Verify no filesystem paths or email/UID leak in serialized analytics
        serialized = resp_a.text
        self.assertNotIn("alpha@roadguard.ai", serialized)
        self.assertNotIn("analytics-uid-alpha", serialized)
        self.assertNotIn("_annotated.jpg", serialized)

        # Switch to User Beta -> must see ONLY Beta's 1 inspection
        self.active_user = AuthenticatedUser(
            uid="analytics-uid-beta",
            email="beta@roadguard.ai",
            email_verified=True,
        )
        resp_b = self.client.get("/api/analytics/summary")
        self.assertEqual(resp_b.status_code, 200)
        b = resp_b.json()
        self.assertEqual(b["total_inspections"], 1)
        self.assertEqual(b["total_drive_events"], 0)
        self.assertEqual(b["total_inspection_detections"], 2)
        self.assertAlmostEqual(b["average_confidence"], 0.5, places=4)
        self.assertEqual([item["id"] for item in b["recent_activity"]], [beta_insp])
        self.assertNotIn(insp_1, resp_b.text)
        self.assertNotIn(drv_1, resp_b.text)


if __name__ == "__main__":
    unittest.main()
