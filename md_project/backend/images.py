"""Disk storage + validation for uploaded images.

Images are written to ``uploads/<user_id>/<uuid>.<ext>``. The per-user folder
keeps one user's files from colliding with another's and makes the auth-checked
serving endpoint a simple ownership lookup.
"""

import io
import uuid
from pathlib import Path

from PIL import Image as PILImage

UPLOAD_DIR = Path(__file__).parent / "uploads"
MAX_BYTES = 5 * 1024 * 1024  # 5 MB

# Pillow format name -> (file extension, response MIME type).
ALLOWED_FORMATS = {
    "PNG": ("png", "image/png"),
    "JPEG": ("jpg", "image/jpeg"),
    "GIF": ("gif", "image/gif"),
    "WEBP": ("webp", "image/webp"),
}


class ImageValidationError(Exception):
    """Raised for client-fixable upload problems; carries an HTTP status."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def validate_and_store(user_id: int, data: bytes) -> tuple[str, str, int]:
    """Validate bytes as a supported image and write them to disk.

    Returns ``(filename, mime, size)``. Trusts Pillow's decode — not the
    client-declared content-type — to decide what the file actually is.
    Blocking (Pillow + disk I/O); call via a threadpool from async code.
    """
    if not data:
        raise ImageValidationError(400, "Empty file")
    if len(data) > MAX_BYTES:
        raise ImageValidationError(413, "Image exceeds the 5 MB limit")

    try:
        probe = PILImage.open(io.BytesIO(data))
        fmt = probe.format
        probe.verify()  # raises on truncated/corrupt data
    except Exception:
        raise ImageValidationError(400, "File is not a valid image")

    if fmt not in ALLOWED_FORMATS:
        raise ImageValidationError(400, f"Unsupported image format: {fmt}")

    ext, mime = ALLOWED_FORMATS[fmt]
    filename = f"{uuid.uuid4().hex}.{ext}"
    user_dir = UPLOAD_DIR / str(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    (user_dir / filename).write_bytes(data)
    return filename, mime, len(data)


def image_path(user_id: int, filename: str) -> Path:
    return UPLOAD_DIR / str(user_id) / filename
