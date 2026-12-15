"""MediaAsset upload and retrieval endpoints."""

import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel
from sqlmodel import select
from starlette.datastructures import UploadFile as StarletteUploadFile

from app.auth import OptionalUserDep, WriterDep, is_public_only
from app.db import SessionDep
from app.models.media_asset import MediaAsset
from app.models.technology import Technology
from app.models.topic import Topic
from app.services.media import ALLOWED_CONTENT_TYPES, MAX_BYTES, upload_media_asset


class MediaAssetRead(BaseModel):
    """Response schema for a MediaAsset (metadata only — no bytes)."""

    id: uuid.UUID
    content_type: str
    width_px: int
    height_px: int
    byte_size: int
    alt_text: str | None
    original_filename: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


router = APIRouter(tags=["media"])


@router.post(
    "/manage/media",
    response_model=MediaAssetRead,
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload_media(
    request: Request,
    session: SessionDep,
    _user: WriterDep,
) -> MediaAssetRead:
    """Upload an image, resize to hero dimensions, store as AVIF.

    Accepts image/jpeg, image/png, image/webp, image/avif up to 10 MB. Resizes
    server-side to 1200x630 (fit-cover, centre-crop) and encodes as AVIF
    quality 70. The multipart body is parsed here, after the Writer check, so
    that an unauthenticated caller's upload is never read or spooled.

    Parameters
    ----------
    request : Request
        Multipart request with one ``file`` part.
    session : SessionDep
        Database session.

    Returns
    -------
    MediaAssetRead
        Created MediaAsset metadata (id, dimensions, content_type).

    Raises
    ------
    HTTPException
        422 if the file is missing, the content type is not allowed, the file
        exceeds the size limit, or the image cannot be decoded.
    """
    async with request.form(max_files=1, max_fields=10) as form:
        file = form.get("file")
        if not isinstance(file, StarletteUploadFile):
            raise HTTPException(status_code=422, detail="Multipart field 'file' is required")

        content_type = file.content_type or ""
        if content_type not in ALLOWED_CONTENT_TYPES:
            raise HTTPException(
                status_code=422,
                detail=f"Unsupported content type '{content_type}'. "
                f"Allowed: {', '.join(sorted(ALLOWED_CONTENT_TYPES))}",
            )

        raw_bytes = await file.read(MAX_BYTES + 1)
        if len(raw_bytes) > MAX_BYTES:
            raise HTTPException(
                status_code=422,
                detail=f"File exceeds maximum size of {MAX_BYTES // (1024 * 1024)} MB",
            )

        try:
            asset = upload_media_asset(
                session=session,
                raw_bytes=raw_bytes,
                content_type=content_type,
                original_filename=file.filename,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    return MediaAssetRead.model_validate(asset)


def _used_by_public_topic(session: SessionDep, asset_id: uuid.UUID) -> bool:
    """Whether a technology of an externally publishable topic uses the asset as hero image."""
    return (
        session.exec(
            select(Technology.id)
            .join(Topic, Topic.id == Technology.topic_id)  # type: ignore[arg-type]
            .where(Technology.hero_image_id == asset_id)
            .where(Topic.not_for_external_publication == False)  # noqa: E712
        ).first()
        is not None
    )


@router.get("/media/{asset_id}")
def get_media(asset_id: uuid.UUID, session: SessionDep, user: OptionalUserDep) -> Response:
    """Return image bytes for a MediaAsset with correct Content-Type.

    Radar visualization uses this to render hero images. Public-only callers only get
    assets that a public topic uses as hero image; others are a 404. Assets that
    no public topic uses are cached privately.

    Parameters
    ----------
    asset_id : uuid.UUID
        MediaAsset identifier.
    session : SessionDep
        Database session.

    Returns
    -------
    Response
        Image bytes with Content-Type and Cache-Control headers.

    Raises
    ------
    HTTPException
        404 if asset not found, or hidden from the caller.
    """
    asset = session.get(MediaAsset, asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="Media asset not found")

    public_asset = _used_by_public_topic(session, asset_id)
    if is_public_only(user) and not public_asset:
        raise HTTPException(status_code=404, detail="Media asset not found")

    scope = "public" if public_asset else "private"
    return Response(
        content=asset.data,
        media_type=asset.content_type,
        headers={
            "Cache-Control": f"{scope}, max-age=31536000, immutable",
        },
    )
