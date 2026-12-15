"""MediaAsset upload pipeline (§3.17)."""

import io
import uuid
from datetime import UTC, datetime

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlmodel import Session

from app.models.media_asset import MediaAsset

ALLOWED_CONTENT_TYPES: frozenset[str] = frozenset(
    {"image/jpeg", "image/png", "image/webp", "image/avif"}
)
ALLOWED_IMAGE_FORMATS: tuple[str, ...] = ("JPEG", "PNG", "WEBP", "AVIF")
MAX_BYTES = 10 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
HERO_WIDTH = 1200
HERO_HEIGHT = 630
AVIF_QUALITY = 70
_IMAGE_ERRORS = (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError)


def upload_media_asset(
    session: Session,
    raw_bytes: bytes,
    content_type: str,
    original_filename: str | None = None,
    alt_text: str | None = None,
) -> MediaAsset:
    """Process, store, and return a new MediaAsset.

    Validates the content type against the whitelist and enforces a 10 MB size cap
    on the raw input. Resizes to 1200×630 (fit-cover, centre-crop) and encodes as
    AVIF quality 70. The original bytes are not retained.

    Parameters
    ----------
    session : Session
        Active database session.
    raw_bytes : bytes
        Raw image bytes from the upload request.
    content_type : str
        MIME type declared by the client (e.g., 'image/jpeg').
    original_filename : str | None
        The client's filename, retained for traceability.
    alt_text : str | None
        Accessibility text for the image.

    Returns
    -------
    MediaAsset
        The persisted MediaAsset row.

    Raises
    ------
    ValueError
        If content_type is not whitelisted, raw_bytes exceeds 10 MB, or the data is
        not a readable image within the pixel limit.
    """
    asset = build_media_asset(session, raw_bytes, content_type, original_filename, alt_text)
    session.commit()
    session.refresh(asset)
    return asset


def decode_image(raw_bytes: bytes, content_type: str) -> Image.Image:
    """Decode uploaded bytes into an RGB image, enforcing type, format and size limits.

    Only JPEG, PNG, WebP and AVIF data is decoded, whatever the declared type
    says, and an image of more than ``MAX_IMAGE_PIXELS`` pixels is refused
    before its pixels are decoded.

    Parameters
    ----------
    raw_bytes : bytes
        Raw image bytes.
    content_type : str
        Declared MIME type.

    Returns
    -------
    Image.Image
        Fully decoded RGB image.

    Raises
    ------
    ValueError
        If content_type is not whitelisted, raw_bytes exceeds 10 MB, the data is
        not a readable JPEG, PNG, WebP or AVIF image, or it has too many pixels.
    """
    return to_rgb(open_image(raw_bytes, content_type))


def open_image(raw_bytes: bytes, content_type: str) -> Image.Image:
    """Open uploaded bytes lazily, enforcing type, format and size limits.

    The dimensions are read and checked against ``MAX_IMAGE_PIXELS``, but the
    pixels are not decoded until ``to_rgb`` is called.

    Parameters
    ----------
    raw_bytes : bytes
        Raw image bytes.
    content_type : str
        Declared MIME type.

    Returns
    -------
    Image.Image
        Lazily loaded image.

    Raises
    ------
    ValueError
        If content_type is not whitelisted, raw_bytes exceeds 10 MB, the data is
        not a readable JPEG, PNG, WebP or AVIF image, or it has too many pixels.
    """
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise ValueError(
            f"content_type {content_type!r} not allowed; "
            f"must be one of {sorted(ALLOWED_CONTENT_TYPES)}"
        )
    if len(raw_bytes) > MAX_BYTES:
        raise ValueError(f"Image exceeds maximum size of {MAX_BYTES // (1024 * 1024)} MB")
    try:
        image = Image.open(io.BytesIO(raw_bytes), formats=ALLOWED_IMAGE_FORMATS)
        width, height = image.size
    except _IMAGE_ERRORS as exc:
        raise _unreadable(exc) from exc
    if width * height > MAX_IMAGE_PIXELS:
        raise ValueError(
            f"Image is {width}x{height} pixels; the maximum is {MAX_IMAGE_PIXELS:,} pixels in total"
        )
    return image


def to_rgb(image: Image.Image) -> Image.Image:
    """Decode the pixels of an image from ``open_image`` into RGB.

    Raises
    ------
    ValueError
        If the pixel data is corrupt or truncated.
    """
    try:
        return image.convert("RGB")
    except _IMAGE_ERRORS as exc:
        raise _unreadable(exc) from exc


def encode_hero_image(image: Image.Image) -> bytes:
    """Resize a decoded image to the hero size (fit-cover) and encode it as AVIF."""
    resized = _fit_cover_crop(image, HERO_WIDTH, HERO_HEIGHT)
    output = io.BytesIO()
    resized.save(output, format="AVIF", quality=AVIF_QUALITY)
    return output.getvalue()


def _unreadable(exc: Exception) -> ValueError:
    return ValueError(
        f"Image could not be read; use a JPEG, PNG, WebP or AVIF file ({type(exc).__name__})"
    )


def build_media_asset(
    session: Session,
    raw_bytes: bytes,
    content_type: str,
    original_filename: str | None = None,
    alt_text: str | None = None,
) -> MediaAsset:
    """Process an image and add the MediaAsset to the session without committing.

    Same validation and encoding as ``upload_media_asset``; the row is flushed
    so its id can be referenced, and the caller owns the transaction.

    Parameters
    ----------
    session : Session
        Active database session.
    raw_bytes : bytes
        Raw image bytes.
    content_type : str
        Declared MIME type.
    original_filename : str | None
        Filename retained for traceability.
    alt_text : str | None
        Accessibility text for the image.

    Returns
    -------
    MediaAsset
        The flushed, uncommitted MediaAsset row.

    Raises
    ------
    ValueError
        If content_type is not whitelisted, raw_bytes exceeds 10 MB, or the data is
        not a readable image within the pixel limit.
    """
    encoded_bytes = encode_hero_image(decode_image(raw_bytes, content_type))
    return store_hero_asset(session, encoded_bytes, original_filename, alt_text)


def store_hero_asset(
    session: Session,
    encoded_bytes: bytes,
    original_filename: str | None = None,
    alt_text: str | None = None,
) -> MediaAsset:
    """Add an already encoded hero image to the session and flush it, without committing."""
    asset = MediaAsset(
        id=uuid.uuid4(),
        content_type="image/avif",
        data=encoded_bytes,
        width_px=HERO_WIDTH,
        height_px=HERO_HEIGHT,
        byte_size=len(encoded_bytes),
        alt_text=alt_text,
        original_filename=original_filename,
        created_at=datetime.now(UTC),
    )
    session.add(asset)
    session.flush()
    return asset


def get_media_asset(session: Session, asset_id: uuid.UUID) -> MediaAsset | None:
    """Fetch a MediaAsset by ID.

    Parameters
    ----------
    session : Session
        Active database session.
    asset_id : uuid.UUID
        Primary key.

    Returns
    -------
    MediaAsset | None
        The asset row, or None if not found.
    """
    return session.get(MediaAsset, asset_id)


def _fit_cover_crop(image: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """Resize image to fill target dimensions with centre crop.

    The crop is taken in source coordinates and resized straight to the target
    size, so the output never exceeds (target_w, target_h) whatever the source
    aspect ratio is.

    Parameters
    ----------
    image : Image.Image
        Source PIL image.
    target_w : int
        Target width in pixels.
    target_h : int
        Target height in pixels.

    Returns
    -------
    Image.Image
        Resized and cropped image of exactly (target_w, target_h).
    """
    return ImageOps.fit(image, (target_w, target_h), Image.Resampling.LANCZOS)
