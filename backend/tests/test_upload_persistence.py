"""Isolated tests for Phase 5 Step 2 upload metadata persistence."""

from __future__ import annotations

from datetime import timezone
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import InspectionRecord, UploadRecord
from app.services import inspection_service


def _build_valid_png(width: int = 640, height: int = 480) -> bytes:
    """Construct a minimal structurally valid PNG matching image_validation._parse_png."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + iend_chunk


class UploadPersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = self.tmp_root / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_uploads.db"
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

        def override_get_settings() -> Settings:
            return self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_settings] = override_get_settings
        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
            uid="test-user-upload",
            email="upload@roadguard.test",
            email_verified=True,
        )
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def test_successful_upload_persists_record_and_matches_file_and_response(self) -> None:
        png_bytes = _build_valid_png(800, 600)
        response = self.client.post(
            "/api/inspections/upload",
            files={"file": ("highway_frame.png", png_bytes, "image/png")},
        )

        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["original_filename"], "highway_frame.png")
        self.assertEqual(body["content_type"], "image/png")
        self.assertEqual(body["size_bytes"], len(png_bytes))
        self.assertEqual(body["image_width"], 800)
        self.assertEqual(body["image_height"], 600)
        self.assertEqual(body["status"], "uploaded")

        # Verify file exists on disk with exact bytes
        stored_file = self.upload_dir / body["filename"]
        self.assertTrue(stored_file.is_file())
        self.assertEqual(stored_file.read_bytes(), png_bytes)

        # Verify original image endpoint still serves it
        img_resp = self.client.get(f"/api/inspections/images/original/{body['upload_id']}")
        self.assertEqual(img_resp.status_code, 200)
        self.assertEqual(img_resp.content, png_bytes)

        # Verify exactly one UploadRecord row and zero InspectionRecord rows
        with self.TestSessionLocal() as session:
            uploads = session.query(UploadRecord).all()
            self.assertEqual(len(uploads), 1)
            self.assertEqual(session.query(InspectionRecord).count(), 0)

            row = uploads[0]
            self.assertEqual(row.upload_id, body["upload_id"])
            self.assertEqual(row.original_filename, "highway_frame.png")
            self.assertEqual(row.stored_filename, body["filename"])
            self.assertEqual(row.stored_path, stored_file.resolve().as_posix())
            self.assertEqual(row.content_type, "image/png")
            self.assertEqual(row.size_bytes, len(png_bytes))
            self.assertEqual(row.image_width, 800)
            self.assertEqual(row.image_height, 600)

            db_ts = row.uploaded_at
            if db_ts.tzinfo is None:
                db_ts = db_ts.replace(tzinfo=timezone.utc)
            self.assertEqual(db_ts.isoformat().replace("+00:00", "Z"), body["uploaded_at"].replace("+00:00", "Z"))

    def test_invalid_uploads_do_not_create_db_records_or_files(self) -> None:
        # 1. Invalid extension
        r1 = self.client.post(
            "/api/inspections/upload",
            files={"file": ("notes.txt", b"not-an-image", "text/plain")},
        )
        self.assertEqual(r1.status_code, 400)

        # 2. Spoofed PNG extension with garbage bytes
        r2 = self.client.post(
            "/api/inspections/upload",
            files={"file": ("fake.png", b"not-actually-a-png", "image/png")},
        )
        self.assertEqual(r2.status_code, 400)

        # 3. Empty 0-byte PNG
        r3 = self.client.post(
            "/api/inspections/upload",
            files={"file": ("empty.png", b"", "image/png")},
        )
        self.assertEqual(r3.status_code, 400)

        with self.TestSessionLocal() as session:
            self.assertEqual(session.query(UploadRecord).count(), 0)

        stored_files = [p for p in self.upload_dir.iterdir() if p.is_file()]
        self.assertEqual(stored_files, [])

    def test_db_failure_rolls_back_and_cleans_only_newly_created_file(self) -> None:
        # Seed an existing upload that must remain untouched
        existing_bytes = _build_valid_png(320, 240)
        seed_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("existing.png", existing_bytes, "image/png")},
        )
        self.assertEqual(seed_resp.status_code, 201)
        existing_file = self.upload_dir / seed_resp.json()["filename"]

        new_bytes = _build_valid_png(640, 480)
        with patch.object(
            Session,
            "commit",
            side_effect=SQLAlchemyError("simulated commit failure"),
        ):
            fail_resp = self.client.post(
                "/api/inspections/upload",
                files={"file": ("new_fail.png", new_bytes, "image/png")},
            )

        self.assertEqual(fail_resp.status_code, 500)

        # Existing DB record intact; failed record not committed
        with self.TestSessionLocal() as session:
            rows = session.query(UploadRecord).all()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0].original_filename, "existing.png")

        # Existing file intact; newly created failed file cleaned up
        stored_files = [p for p in self.upload_dir.iterdir() if p.is_file()]
        self.assertEqual(stored_files, [existing_file])
        self.assertEqual(existing_file.read_bytes(), existing_bytes)

    def test_transient_duplicate_id_retries_safely(self) -> None:
        png_a = _build_valid_png(400, 300)
        png_b = _build_valid_png(500, 400)

        first_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("first.png", png_a, "image/png")},
        )
        self.assertEqual(first_resp.status_code, 201)
        first_id = first_resp.json()["upload_id"]

        # Return colliding first_id once, then a fresh unique ID
        with patch.object(
            inspection_service,
            "generate_upload_id",
            side_effect=[first_id, "UPL-ABCDEF123456"],
        ):
            second_resp = self.client.post(
                "/api/inspections/upload",
                files={"file": ("second.png", png_b, "image/png")},
            )

        self.assertEqual(second_resp.status_code, 201)
        self.assertEqual(second_resp.json()["upload_id"], "UPL-ABCDEF123456")

        with self.TestSessionLocal() as session:
            self.assertEqual(session.query(UploadRecord).count(), 2)

    def test_forced_duplicate_id_does_not_overwrite_existing_file_or_record(self) -> None:
        png_a = _build_valid_png(400, 300)
        png_b = _build_valid_png(900, 700)

        first_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("original.png", png_a, "image/png")},
        )
        self.assertEqual(first_resp.status_code, 201)
        first_id = first_resp.json()["upload_id"]
        first_file = self.upload_dir / first_resp.json()["filename"]

        # Case A: Forced collision caught before disk write -> 409, existing file preserved
        with patch.object(
            inspection_service,
            "generate_upload_id",
            return_value=first_id,
        ):
            dup_resp = self.client.post(
                "/api/inspections/upload",
                files={"file": ("overwrite_attempt.png", png_b, "image/png")},
            )

        self.assertEqual(dup_resp.status_code, 409)
        self.assertEqual(first_file.read_bytes(), png_a)

        # Case B: Forced IntegrityError on commit when DB row already exists for upload_id
        db_only_id = "UPL-DBONLY000001"
        with self.TestSessionLocal() as session:
            session.add(
                UploadRecord(
                    upload_id=db_only_id,
                    original_filename="seeded.png",
                    stored_filename=f"{db_only_id}.png",
                    stored_path=(self.upload_dir / f"{db_only_id}.png").as_posix(),
                    content_type="image/png",
                    size_bytes=len(png_a),
                    image_width=400,
                    image_height=300,
                )
            )
            session.commit()

        with (
            patch.object(inspection_service, "generate_upload_id", return_value=db_only_id),
            patch.object(inspection_service, "_upload_id_exists", return_value=False),
        ):
            integrity_resp = self.client.post(
                "/api/inspections/upload",
                files={"file": ("dup_db.png", png_b, "image/png")},
            )

        self.assertEqual(integrity_resp.status_code, 409)
        # Ensure the newly written file was cleaned up on IntegrityError rollback
        self.assertFalse((self.upload_dir / f"{db_only_id}.png").exists())

        with self.TestSessionLocal() as session:
            rows = session.query(UploadRecord).all()
            self.assertEqual(len(rows), 2)
            by_id = {r.upload_id: r for r in rows}
            self.assertEqual(by_id[first_id].original_filename, "original.png")
            self.assertEqual(by_id[db_only_id].original_filename, "seeded.png")

    def test_decompression_bomb_dimensions_and_pixel_limits_are_rejected(self) -> None:
        oversized_dim_png = _build_valid_png(12000, 100)
        dim_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("wide_bomb.png", oversized_dim_png, "image/png")},
        )
        self.assertEqual(dim_resp.status_code, 400)
        self.assertIn("maximum allowed dimension", dim_resp.json()["detail"].lower())

        oversized_pixels_png = _build_valid_png(6000, 6000)
        px_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("pixel_bomb.png", oversized_pixels_png, "image/png")},
        )
        self.assertEqual(px_resp.status_code, 400)
        self.assertIn("pixel count", px_resp.json()["detail"].lower())


if __name__ == "__main__":
    unittest.main(verbosity=2)
