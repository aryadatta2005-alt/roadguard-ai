"""Isolated tests for Phase 5 Step 4 Inspection History List and Detail APIs."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import tempfile
import unittest

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import InspectionRecord, UploadRecord


class HistoryApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = self.tmp_root / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_history.db"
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
            models_dir=self.models_dir,
        )

        app.dependency_overrides[get_settings] = lambda: self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
            uid="test-user-history",
            email="history@roadguard.test",
            email_verified=True,
        )
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _seed_inspection(
        self,
        *,
        upload_id: str,
        inspection_id: str,
        original_filename: str,
        analyzed_at: datetime,
        severity_level: str,
        risk_score: float,
        total_detections: int,
        detections: list[dict] | None = None,
        class_counts: dict[str, int] | None = None,
        user_uid: str | None = "test-user-history",
    ) -> None:
        uploaded_at = analyzed_at - timedelta(minutes=2)
        stored_path = (self.upload_dir / f"{upload_id}.jpg").as_posix()
        annotated_path = (self.annotated_dir / f"{upload_id}_annotated.jpg").as_posix()

        counts = class_counts or {
            "longitudinal_crack": 0,
            "transverse_crack": 0,
            "alligator_crack": 0,
            "pothole": total_detections,
        }
        dets = detections if detections is not None else [
            {
                "class_id": 3,
                "class_name": "pothole",
                "confidence": 0.875,
                "bbox_xyxy": [10.0, 20.0, 120.0, 140.0],
                "bbox_normalized": [0.25, 0.35, 0.22, 0.28],
            }
        ][:total_detections]

        with self.TestSessionLocal() as session:
            upload = UploadRecord(
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename=original_filename,
                stored_filename=f"{upload_id}.jpg",
                stored_path=stored_path,
                content_type="image/jpeg",
                size_bytes=54321,
                image_width=1280,
                image_height=720,
                uploaded_at=uploaded_at,
                created_at=uploaded_at,
            )
            inspection = InspectionRecord(
                inspection_id=inspection_id,
                upload_id=upload_id,
                user_uid=user_uid,
                original_filename=original_filename,
                stored_image_path=stored_path,
                annotated_image_path=annotated_path,
                analyzed_at=analyzed_at,
                model_name="roadguard_yolo.pt",
                confidence_threshold=0.25,
                inference_time_ms=28.4,
                image_width=1280,
                image_height=720,
                total_detections=total_detections,
                risk_score=risk_score,
                severity_level=severity_level,
                damage_summary=f"{total_detections} detection(s) summary.",
                recommendation=f"Recommendation for {severity_level}.",
                is_heuristic=True,
                class_counts=counts,
                class_breakdown={
                    "longitudinal_crack": {"count": counts["longitudinal_crack"], "max_confidence": None, "weighted_contribution": 0.0},
                    "transverse_crack": {"count": counts["transverse_crack"], "max_confidence": None, "weighted_contribution": 0.0},
                    "alligator_crack": {"count": counts["alligator_crack"], "max_confidence": None, "weighted_contribution": 0.0},
                    "pothole": {"count": counts["pothole"], "max_confidence": 0.875 if counts["pothole"] else None, "weighted_contribution": risk_score},
                },
                reasoning=[f"Reason 1 for {inspection_id}"],
                detections=dets,
                created_at=analyzed_at,
                updated_at=analyzed_at,
            )
            session.add_all([upload, inspection])
            session.commit()

    def _seed_standard_dataset(self) -> None:
        base = datetime(2026, 11, 20, 10, 0, 0, tzinfo=timezone.utc)
        self._seed_inspection(
            upload_id="UPL-A11111111111",
            inspection_id="INSP-001000000001",
            original_filename="Sector_4_North.jpg",
            analyzed_at=base,
            severity_level="LOW",
            risk_score=15.0,
            total_detections=1,
        )
        self._seed_inspection(
            upload_id="UPL-B22222222222",
            inspection_id="INSP-002000000002",
            original_filename="industrial_ring_100%.jpg",
            analyzed_at=base + timedelta(days=1),
            severity_level="MEDIUM",
            risk_score=38.5,
            total_detections=2,
        )
        self._seed_inspection(
            upload_id="UPL-C33333333333",
            inspection_id="INSP-003000000003",
            original_filename="harbor_junction.png",
            analyzed_at=base + timedelta(days=2),
            severity_level="HIGH",
            risk_score=64.0,
            total_detections=3,
        )
        self._seed_inspection(
            upload_id="UPL-D44444444444",
            inspection_id="INSP-004000000004",
            original_filename="downtown_bridge.webp",
            analyzed_at=base + timedelta(days=3),
            severity_level="CRITICAL",
            risk_score=91.2,
            total_detections=5,
        )
        self._seed_inspection(
            upload_id="UPL-E55555555555",
            inspection_id="INSP-005000000005",
            original_filename="oakridge_west.jpg",
            analyzed_at=base + timedelta(days=3),  # Same timestamp as INSP-004 for tie-breaker tests
            severity_level="HIGH",
            risk_score=64.0,  # Same risk_score as INSP-003 for tie-breaker tests
            total_detections=4,
        )

    def test_empty_history_and_pagination_defaults(self) -> None:
        resp = self.client.get("/api/inspections")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["items"], [])
        self.assertEqual(body["page"], 1)
        self.assertEqual(body["page_size"], 20)
        self.assertEqual(body["total"], 0)
        self.assertEqual(body["total_pages"], 0)
        self.assertFalse(body["has_next"])
        self.assertFalse(body["has_previous"])

    def test_pagination_boundaries_and_page_size_validation(self) -> None:
        self._seed_standard_dataset()

        p1 = self.client.get("/api/inspections", params={"page": 1, "page_size": 2})
        self.assertEqual(p1.status_code, 200)
        b1 = p1.json()
        self.assertEqual(len(b1["items"]), 2)
        self.assertEqual(b1["total"], 5)
        self.assertEqual(b1["total_pages"], 3)
        self.assertTrue(b1["has_next"])
        self.assertFalse(b1["has_previous"])

        p2 = self.client.get("/api/inspections", params={"page": 2, "page_size": 2})
        b2 = p2.json()
        self.assertEqual(len(b2["items"]), 2)
        self.assertTrue(b2["has_next"])
        self.assertTrue(b2["has_previous"])

        p3 = self.client.get("/api/inspections", params={"page": 3, "page_size": 2})
        b3 = p3.json()
        self.assertEqual(len(b3["items"]), 1)
        self.assertFalse(b3["has_next"])
        self.assertTrue(b3["has_previous"])

        p_beyond = self.client.get("/api/inspections", params={"page": 4, "page_size": 2})
        b_beyond = p_beyond.json()
        self.assertEqual(b_beyond["items"], [])
        self.assertFalse(b_beyond["has_next"])
        self.assertTrue(b_beyond["has_previous"])

        # Page & page_size validation boundaries
        self.assertEqual(self.client.get("/api/inspections", params={"page": 0}).status_code, 422)
        self.assertEqual(self.client.get("/api/inspections", params={"page_size": 0}).status_code, 422)
        self.assertEqual(self.client.get("/api/inspections", params={"page_size": 101}).status_code, 422)
        self.assertEqual(self.client.get("/api/inspections", params={"page_size": 100}).status_code, 200)

    def test_search_across_ids_and_filename_case_insensitive_and_trimmed(self) -> None:
        self._seed_standard_dataset()

        # By inspection_id (lowercase + surrounding spaces)
        r_insp = self.client.get("/api/inspections", params={"search": "  insp-003000  "})
        self.assertEqual(r_insp.status_code, 200)
        self.assertEqual([i["inspection_id"] for i in r_insp.json()["items"]], ["INSP-003000000003"])

        # By upload_id (lowercase)
        r_upl = self.client.get("/api/inspections", params={"search": "upl-b222"})
        self.assertEqual(r_upl.status_code, 200)
        self.assertEqual([i["upload_id"] for i in r_upl.json()["items"]], ["UPL-B22222222222"])

        # By filename (case-insensitive + literal % / _ characters)
        r_file = self.client.get("/api/inspections", params={"search": "sector_4"})
        self.assertEqual(r_file.status_code, 200)
        self.assertEqual([i["inspection_id"] for i in r_file.json()["items"]], ["INSP-001000000001"])

        r_pct = self.client.get("/api/inspections", params={"search": "100%"})
        self.assertEqual(r_pct.status_code, 200)
        self.assertEqual([i["inspection_id"] for i in r_pct.json()["items"]], ["INSP-002000000002"])

        # Whitespace-only search behaves as no search
        r_empty = self.client.get("/api/inspections", params={"search": "   "})
        self.assertEqual(r_empty.status_code, 200)
        self.assertEqual(r_empty.json()["total"], 5)

    def test_severity_filter_and_validation(self) -> None:
        self._seed_standard_dataset()

        r_high = self.client.get("/api/inspections", params={"severity": " high "})
        self.assertEqual(r_high.status_code, 200)
        ids = {item["inspection_id"] for item in r_high.json()["items"]}
        self.assertEqual(ids, {"INSP-003000000003", "INSP-005000000005"})

        r_bad = self.client.get("/api/inspections", params={"severity": "EXTREME"})
        self.assertEqual(r_bad.status_code, 422)

    def test_date_filters_and_validation(self) -> None:
        self._seed_standard_dataset()

        # start_date inclusive
        r_start = self.client.get("/api/inspections", params={"start_date": "2026-11-22"})
        self.assertEqual(r_start.status_code, 200)
        self.assertEqual(r_start.json()["total"], 3)

        # end_date inclusive full day
        r_end = self.client.get("/api/inspections", params={"end_date": "2026-11-21"})
        self.assertEqual(r_end.status_code, 200)
        self.assertEqual(r_end.json()["total"], 2)

        # exact ISO datetime range
        r_range = self.client.get(
            "/api/inspections",
            params={
                "start_date": "2026-11-21T00:00:00Z",
                "end_date": "2026-11-22T23:59:59Z",
            },
        )
        self.assertEqual(r_range.status_code, 200)
        self.assertEqual(r_range.json()["total"], 2)

        # start_date > end_date -> 422
        r_inverted = self.client.get(
            "/api/inspections",
            params={"start_date": "2026-11-25", "end_date": "2026-11-20"},
        )
        self.assertEqual(r_inverted.status_code, 422)

        # malformed date -> 422
        r_malformed = self.client.get("/api/inspections", params={"start_date": "not-a-date"})
        self.assertEqual(r_malformed.status_code, 422)

    def test_sorting_ascending_descending_secondary_tiebreaker_and_validation(self) -> None:
        self._seed_standard_dataset()

        # Default sort: analyzed_at desc, secondary id desc -> INSP-005 then INSP-004 (same analyzed_at)
        r_default = self.client.get("/api/inspections")
        default_ids = [item["inspection_id"] for item in r_default.json()["items"]]
        self.assertEqual(
            default_ids,
            [
                "INSP-005000000005",
                "INSP-004000000004",
                "INSP-003000000003",
                "INSP-002000000002",
                "INSP-001000000001",
            ],
        )

        # Ascending by risk_score, tie on 64.0 broken by id asc -> INSP-003 before INSP-005
        r_risk_asc = self.client.get(
            "/api/inspections",
            params={"sort_by": "risk_score", "sort_order": "asc"},
        )
        self.assertEqual(r_risk_asc.status_code, 200)
        risk_asc_ids = [item["inspection_id"] for item in r_risk_asc.json()["items"]]
        self.assertEqual(
            risk_asc_ids,
            [
                "INSP-001000000001",
                "INSP-002000000002",
                "INSP-003000000003",
                "INSP-005000000005",
                "INSP-004000000004",
            ],
        )

        # Semantic severity_level sort desc: CRITICAL -> HIGH -> HIGH -> MEDIUM -> LOW
        r_sev_desc = self.client.get(
            "/api/inspections",
            params={"sort_by": "severity_level", "sort_order": "desc"},
        )
        self.assertEqual(r_sev_desc.status_code, 200)
        sev_levels = [item["severity_level"] for item in r_sev_desc.json()["items"]]
        self.assertEqual(sev_levels, ["CRITICAL", "HIGH", "HIGH", "MEDIUM", "LOW"])

        # Invalid sort_by / sort_order -> 422
        self.assertEqual(
            self.client.get("/api/inspections", params={"sort_by": "original_filename"}).status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/inspections", params={"sort_order": "sideways"}).status_code,
            422,
        )

    def test_list_response_is_lightweight_and_hides_filesystem_paths(self) -> None:
        self._seed_standard_dataset()
        resp = self.client.get("/api/inspections")
        self.assertEqual(resp.status_code, 200)
        first = resp.json()["items"][0]

        for forbidden_key in (
            "detections",
            "reasoning",
            "class_breakdown",
            "damage_summary",
            "recommendation",
            "stored_image_path",
            "annotated_image_path",
            "stored_path",
        ):
            self.assertNotIn(forbidden_key, first)

        self.assertEqual(
            first["original_image_url"],
            f"/api/inspections/images/original/{first['upload_id']}",
        )
        self.assertEqual(
            first["annotated_image_url"],
            f"/api/inspections/images/annotated/{first['upload_id']}",
        )
        # Ensure no local path leaked into serialized response text
        self.assertNotIn(str(self.tmp_root), resp.text)
        self.assertIn("avg_confidence", first)
        self.assertIn("confidence_sample_count", first)

    def test_detail_endpoint_returns_full_payload_and_404_when_missing(self) -> None:
        self._seed_standard_dataset()

        r_ok = self.client.get("/api/inspections/insp-003000000003")
        self.assertEqual(r_ok.status_code, 200)
        detail = r_ok.json()

        self.assertEqual(detail["inspection_id"], "INSP-003000000003")
        self.assertEqual(detail["upload_id"], "UPL-C33333333333")
        self.assertEqual(detail["original_filename"], "harbor_junction.png")
        self.assertEqual(detail["severity_level"], "HIGH")
        self.assertEqual(detail["risk_score"], 64.0)
        self.assertEqual(detail["total_detections"], 3)
        self.assertEqual(detail["model_name"], "roadguard_yolo.pt")
        self.assertEqual(detail["model_weights"], "roadguard_yolo.pt")
        self.assertIsNotNone(detail["uploaded_at"])
        self.assertEqual(detail["severity_status"], "computed")
        self.assertEqual(detail["severity"]["recommendation"], "Recommendation for HIGH.")
        self.assertEqual(detail["severity"]["reasoning"], ["Reason 1 for INSP-003000000003"])
        self.assertEqual(len(detail["detections"]), 1)
        self.assertEqual(detail["detections"][0]["class_name"], "pothole")
        self.assertEqual(detail["detections"][0]["confidence"], 0.875)
        self.assertEqual(detail["data_warnings"], [])
        self.assertEqual(
            detail["original_image_url"],
            "/api/inspections/images/original/UPL-C33333333333",
        )
        self.assertEqual(
            detail["annotated_image_url"],
            "/api/inspections/images/annotated/UPL-C33333333333",
        )
        for forbidden_key in ("stored_image_path", "annotated_image_path", "stored_path"):
            self.assertNotIn(forbidden_key, detail)
        self.assertNotIn(str(self.tmp_root), r_ok.text)

        r_missing = self.client.get("/api/inspections/INSP-DOESNOTEXIST")
        self.assertEqual(r_missing.status_code, 404)

    def test_malformed_stored_json_handled_gracefully(self) -> None:
        self._seed_standard_dataset()

        # Corrupt stored JSON fields directly in SQLite row
        with self.test_engine.begin() as conn:
            conn.execute(
                text(
                    """
                    UPDATE inspections
                    SET detections = :bad_dets,
                        class_counts = :bad_counts,
                        class_breakdown = :bad_breakdown,
                        reasoning = :bad_reasoning
                    WHERE inspection_id = 'INSP-001000000001'
                    """
                ),
                {
                    "bad_dets": '{"not": "a list"}',
                    "bad_counts": '"not-a-dict"',
                    "bad_breakdown": '{"pothole": "corrupted"}',
                    "bad_reasoning": "12345",
                },
            )

        # List endpoint must still return 200 without crashing
        list_resp = self.client.get("/api/inspections", params={"search": "INSP-001000000001"})
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(len(list_resp.json()["items"]), 1)

        # Detail endpoint must return 200 with safe fallbacks and clear data_warnings
        detail_resp = self.client.get("/api/inspections/INSP-001000000001")
        self.assertEqual(detail_resp.status_code, 200)
        detail = detail_resp.json()
        self.assertEqual(detail["detections"], [])
        self.assertEqual(detail["severity"]["reasoning"], [])
        self.assertGreaterEqual(len(detail["data_warnings"]), 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
