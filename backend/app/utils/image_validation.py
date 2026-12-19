"""Lightweight standard-library image content validation and metadata extraction.

Validates actual binary signatures, structural headers, and pixel dimensions for
JPEG, PNG, and WEBP without requiring OpenCV or PyTorch in Phase 2.
"""

from dataclasses import dataclass
from pathlib import Path
import struct
import zlib
from typing import Dict, Optional, Set, Tuple

ALLOWED_EXTENSIONS: Set[str] = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_MIME_TYPES: Set[str] = {"image/jpeg", "image/png", "image/webp"}
DEFAULT_MAX_IMAGE_DIMENSION = 8192
DEFAULT_MAX_IMAGE_PIXELS = 25_000_000
EXTENSION_TO_CANONICAL: Dict[str, Tuple[str, str]] = {
    ".jpg": (".jpg", "image/jpeg"),
    ".jpeg": (".jpg", "image/jpeg"),
    ".png": (".png", "image/png"),
    ".webp": (".webp", "image/webp"),
}

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
JPEG_SOF_MARKERS = {
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
}


class ImageValidationError(ValueError):
    """Raised when an uploaded file fails extension, MIME, size, or content validation."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class ValidatedImageMetadata:
    """Verified image metadata derived from binary header inspection."""

    canonical_extension: str
    detected_mime_type: str
    width: Optional[int]
    height: Optional[int]


def _parse_png(data: bytes) -> Tuple[int, int]:
    """Validate PNG signature, IHDR chunk CRC/dimensions, and trailing IEND marker."""
    if len(data) < 33 or not data.startswith(PNG_SIGNATURE):
        raise ImageValidationError("Malformed PNG file: invalid PNG signature.")

    ihdr_len = struct.unpack(">I", data[8:12])[0]
    chunk_type = data[12:16]
    if ihdr_len != 13 or chunk_type != b"IHDR":
        raise ImageValidationError("Malformed PNG file: missing or invalid IHDR header.")

    ihdr_body = data[16:29]
    stored_crc = struct.unpack(">I", data[29:33])[0]
    computed_crc = zlib.crc32(chunk_type + ihdr_body) & 0xFFFFFFFF
    if stored_crc != computed_crc:
        raise ImageValidationError("Malformed PNG file: corrupted IHDR checksum.")

    width, height = struct.unpack(">II", ihdr_body[:8])
    if width <= 0 or height <= 0:
        raise ImageValidationError("Malformed PNG file: invalid image dimensions.")

    if b"IEND" not in data[-16:]:
        raise ImageValidationError("Malformed PNG file: truncated image stream.")

    return width, height


def _parse_jpeg(data: bytes) -> Tuple[int, int]:
    """Validate JPEG SOI/EOI markers and parse Start-Of-Frame dimensions."""
    if len(data) < 4 or data[:3] != b"\xff\xd8\xff":
        raise ImageValidationError("Malformed JPEG file: invalid JPEG header.")

    pos = 2
    length = len(data)
    dimensions: Optional[Tuple[int, int]] = None

    while pos + 1 < length:
        if data[pos] != 0xFF:
            pos += 1
            continue
        while pos < length and data[pos] == 0xFF:
            pos += 1
        if pos >= length:
            break

        marker = data[pos]
        pos += 1

        # Standalone markers without length field
        if marker == 0x00 or marker == 0x01 or 0xD0 <= marker <= 0xD7 or marker == 0xD8:
            continue
        if marker == 0xD9:  # EOI
            break

        if pos + 2 > length:
            raise ImageValidationError("Malformed JPEG file: truncated segment header.")

        segment_len = struct.unpack(">H", data[pos : pos + 2])[0]
        if segment_len < 2 or pos + segment_len > length:
            raise ImageValidationError("Malformed JPEG file: invalid segment length.")

        if marker in JPEG_SOF_MARKERS:
            if segment_len < 7:
                raise ImageValidationError("Malformed JPEG file: invalid frame header.")
            height, width = struct.unpack(">HH", data[pos + 3 : pos + 7])
            if width <= 0 or height <= 0:
                raise ImageValidationError("Malformed JPEG file: invalid image dimensions.")
            dimensions = (width, height)
            break

        if marker == 0xDA:  # Start of Scan (entropy data follows)
            break

        pos += segment_len

    if dimensions is None:
        raise ImageValidationError("Malformed JPEG file: could not locate image frame metadata.")

    if not data.rstrip(b"\x00\r\n ").endswith(b"\xff\xd9") and b"\xff\xd9" not in data[-128:]:
        raise ImageValidationError("Malformed JPEG file: truncated image stream.")

    return dimensions


def _parse_webp(data: bytes) -> Tuple[int, int]:
    """Validate RIFF/WEBP container and parse VP8, VP8L, or VP8X dimensions."""
    if len(data) < 25 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise ImageValidationError("Malformed WEBP file: invalid RIFF/WEBP header.")

    riff_size = struct.unpack("<I", data[4:8])[0]
    if riff_size < 12 or riff_size + 8 > len(data):
        raise ImageValidationError("Malformed WEBP file: invalid RIFF payload length.")

    chunk_fourcc = data[12:16]
    chunk_size = struct.unpack("<I", data[16:20])[0]
    payload_start = 20

    if payload_start + min(chunk_size, 5) > len(data):
        raise ImageValidationError("Malformed WEBP file: truncated image chunk.")

    if chunk_fourcc == b"VP8 " and chunk_size >= 10 and len(data) >= 30:
        # Lossy VP8 bitstream: frame tag (3 bytes) + 0x9d 0x01 0x2a start code
        if data[23:26] != b"\x9d\x01\x2a":
            raise ImageValidationError("Malformed WEBP file: invalid VP8 frame signature.")
        raw_w, raw_h = struct.unpack("<HH", data[26:30])
        width = raw_w & 0x3FFF
        height = raw_h & 0x3FFF
    elif chunk_fourcc == b"VP8L" and chunk_size >= 5 and len(data) >= 25:
        if data[20] != 0x2F:
            raise ImageValidationError("Malformed WEBP file: invalid VP8L signature.")
        bits = struct.unpack("<I", data[21:25])[0]
        width = (bits & 0x3FFF) + 1
        height = ((bits >> 14) & 0x3FFF) + 1
    elif chunk_fourcc == b"VP8X" and chunk_size >= 10 and len(data) >= 30:
        width = int.from_bytes(data[24:27], "little") + 1
        height = int.from_bytes(data[27:30], "little") + 1
    else:
        raise ImageValidationError("Malformed WEBP file: unsupported or corrupted chunk format.")

    if width <= 0 or height <= 0:
        raise ImageValidationError("Malformed WEBP file: invalid image dimensions.")

    return width, height


def validate_image_upload(
    *,
    original_filename: Optional[str],
    declared_content_type: Optional[str],
    data: bytes,
    max_size_bytes: int,
    max_dimension: int = DEFAULT_MAX_IMAGE_DIMENSION,
    max_pixels: int = DEFAULT_MAX_IMAGE_PIXELS,
) -> ValidatedImageMetadata:
    """Validate filename extension, MIME type, size bounds, and actual binary image data."""
    if not original_filename:
        raise ImageValidationError("Missing filename in upload payload.")

    safe_name = Path(original_filename).name
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ImageValidationError(
            "Unsupported file extension. Allowed formats: JPG, JPEG, PNG, WEBP."
        )

    normalized_mime = (declared_content_type or "").split(";")[0].strip().lower()
    if normalized_mime == "image/jpg":
        normalized_mime = "image/jpeg"

    if normalized_mime and normalized_mime not in ALLOWED_MIME_TYPES:
        raise ImageValidationError(
            "Unsupported MIME type. Allowed image types: image/jpeg, image/png, image/webp."
        )

    if len(data) == 0:
        raise ImageValidationError("Uploaded image file is empty (0 bytes).")

    if len(data) > max_size_bytes:
        max_mb = max_size_bytes / (1024 * 1024)
        raise ImageValidationError(
            f"File exceeds the maximum allowed size of {max_mb:.0f} MB.",
            status_code=413,
        )

    # Detect actual format from magic bytes rather than trusting filename or MIME header
    if data.startswith(PNG_SIGNATURE):
        width, height = _parse_png(data)
        detected_ext, detected_mime = ".png", "image/png"
    elif data.startswith(b"\xff\xd8\xff"):
        width, height = _parse_jpeg(data)
        detected_ext, detected_mime = ".jpg", "image/jpeg"
    elif len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        width, height = _parse_webp(data)
        detected_ext, detected_mime = ".webp", "image/webp"
    else:
        raise ImageValidationError(
            "File content is not a valid JPEG, PNG, or WEBP image."
        )

    if width > max_dimension or height > max_dimension:
        raise ImageValidationError(
            f"Image dimensions ({width}x{height}) exceed the maximum allowed dimension of {max_dimension} px."
        )
    if width * height > max_pixels:
        raise ImageValidationError(
            f"Image pixel count ({width}x{height} = {width * height:,} pixels) exceeds the maximum allowed limit of {max_pixels:,} pixels."
        )

    expected_ext, expected_mime = EXTENSION_TO_CANONICAL[ext]
    if detected_ext != expected_ext:
        raise ImageValidationError(
            f"File content ({detected_mime}) does not match file extension ({ext})."
        )
    if normalized_mime and normalized_mime != expected_mime:
        raise ImageValidationError(
            f"Declared MIME type ({normalized_mime}) does not match image content ({detected_mime})."
        )

    return ValidatedImageMetadata(
        canonical_extension=detected_ext,
        detected_mime_type=detected_mime,
        width=width,
        height=height,
    )
