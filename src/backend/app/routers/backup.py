"""Admin backup/restore endpoints. Streams the zipped DB+media as one download."""

from __future__ import annotations

import contextlib
import json
import os
import tempfile
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Form, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.datastructures import UploadFile

from app.auth import AdminDep
from app.db import SessionDep
from app.services.backup_service import (
    BackupAuthError,
    BackupFormatError,
    export_backup_to_file,
    inspect_backup,
    restore_backup,
)

router = APIRouter(prefix="/admin/backup", tags=["admin-backup"])


def _filename(encrypted: bool) -> str:
    timestamp = datetime.now().strftime("%Y%m%d-%H%M")
    suffix = "-encrypted.bin" if encrypted else ".zip"
    return f"nodus-backup-{timestamp}{suffix}"


def _stream_response(
    session: SessionDep,
    background: BackgroundTasks,
    password: str | None,
) -> FileResponse:
    """Build the backup on disk and return it as a streaming FileResponse.

    The tempfile is unlinked after the response finishes via BackgroundTasks
    so we don't pile up half-finished exports.
    """
    fd, tmp_path = tempfile.mkstemp(prefix="nodus-backup-", suffix=".bin")
    os.close(fd)
    try:
        export_backup_to_file(session, tmp_path, password=password or None)
    except Exception:
        with contextlib.suppress(OSError):
            os.unlink(tmp_path)
        raise
    background.add_task(os.unlink, tmp_path)
    encrypted = bool(password)
    return FileResponse(
        tmp_path,
        media_type="application/octet-stream" if encrypted else "application/zip",
        filename=_filename(encrypted),
    )


@router.get("")
def download_backup(
    session: SessionDep,
    _admin: AdminDep,
    background: BackgroundTasks,
) -> FileResponse:
    """Download the full DB+media as a plain zip.

    Designed for scripted pulls — bearer token in the Authorization header
    is the only secret needed. No query parameters; no encryption layer.
    Use POST /api/admin/backup/download when an encryption envelope is
    required.
    """
    return _stream_response(session, background, password=None)


@router.post("/download")
async def download_backup_encrypted(
    session: SessionDep,
    _admin: AdminDep,
    background: BackgroundTasks,
    password: Annotated[str | None, Form()] = None,
) -> FileResponse:
    """Download the backup with an optional AES-256-GCM envelope.

    Identical to GET / when `password` is blank. The password is read from
    the request body so it does not leak into access logs or browser history
    the way a GET query parameter would.
    """
    return _stream_response(session, background, password=password)


@dataclass(frozen=True)
class _BackupUpload:
    payload: bytes
    fields: dict[str, str]


async def _backup_after_admin(request: Request, _admin: AdminDep) -> _BackupUpload:
    """Read the multipart backup upload only once the caller is known to be an admin.

    Form parameters would be parsed before the admin check, so an anonymous
    caller could make the server spool a body up to the large limit.
    """
    async with request.form(max_files=1, max_fields=10) as form:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise HTTPException(status_code=422, detail="Multipart field 'file' is required")
        payload = await file.read()
        fields = {k: v for k, v in form.items() if isinstance(v, str)}
    return _BackupUpload(payload, fields)


_MULTIPART_BODY = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {"type": "string", "format": "binary"},
                        "password": {"type": "string"},
                        "mode": {"type": "string", "enum": ["fresh", "addon"]},
                        "resolutions_json": {"type": "string"},
                    },
                }
            }
        },
    }
}


@router.post("/inspect", openapi_extra=_MULTIPART_BODY)
async def inspect_uploaded(
    session: SessionDep,
    upload: Annotated[_BackupUpload, Depends(_backup_after_admin)],
) -> dict[str, object]:
    """Read the manifest + identify which rows would conflict on add-on import."""
    payload = upload.payload
    password = upload.fields.get("password")
    try:
        report = inspect_backup(session, payload, password=password or None)
    except BackupAuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except BackupFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "format_version": report.format_version,
        "exported_at": report.exported_at,
        "encrypted": report.encrypted,
        "table_counts": report.table_counts,
        "conflicts": [
            {
                "table": c.table,
                "natural_key": c.natural_key,
                "incoming": c.incoming,
                "existing": c.existing,
            }
            for c in report.conflicts
        ],
    }


@router.post("/restore", openapi_extra=_MULTIPART_BODY)
async def restore_uploaded(
    session: SessionDep,
    upload: Annotated[_BackupUpload, Depends(_backup_after_admin)],
) -> dict[str, int]:
    """Apply the backup. `mode` = "fresh" wipes existing rows first; "addon" merges.

    `resolutions_json` is an optional JSON-encoded map keyed by `<table>:<key>`
    with values "skip" | "overwrite" — drives per-row conflict handling in
    addon mode. Anything missing defaults to "skip".
    """
    mode = upload.fields.get("mode", "addon")
    password = upload.fields.get("password")
    resolutions_json = upload.fields.get("resolutions_json")
    if mode not in {"fresh", "addon"}:
        raise HTTPException(status_code=400, detail="mode must be 'fresh' or 'addon'")
    payload = upload.payload
    resolutions: dict[str, str] = {}
    if resolutions_json:
        try:
            parsed = json.loads(resolutions_json)
            if isinstance(parsed, dict):
                resolutions = {
                    str(k): str(v)
                    for k, v in parsed.items()
                    if isinstance(v, str) and v in {"skip", "overwrite"}
                }
        except json.JSONDecodeError:
            raise HTTPException(
                status_code=400, detail="resolutions_json is not valid JSON"
            ) from None
    try:
        return restore_backup(
            session,
            payload,
            password=password or None,
            mode=mode,
            resolutions=resolutions,
        )
    except BackupAuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except BackupFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
