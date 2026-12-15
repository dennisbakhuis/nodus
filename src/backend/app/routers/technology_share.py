"""Share the radar's technologies with another Nodus instance, without internal data."""

import logging

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import ValidationError

from app.auth import AdminDep, WriterDep, is_synthetic_admin
from app.db import SessionDep
from app.schemas.technology_share import (
    ShareExportPreview,
    ShareExportRequest,
    ShareImportRequest,
    TechnologyImportReport,
    TechnologyShareEnvelope,
)
from app.services.technology_share import (
    apply_import,
    build_export,
    default_source,
    group_availability,
    plan_import,
    preview_export,
    resolve_content,
    resolve_selection,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/manage", tags=["management-technology-share"])


@router.post(
    "/export/technologies",
    response_model=TechnologyShareEnvelope | ShareExportPreview,
)
def export_technologies(
    response: Response,
    session: SessionDep,
    user: WriterDep,
    payload: ShareExportRequest | None = None,
    dry_run: bool = Query(default=False),
) -> TechnologyShareEnvelope | ShareExportPreview:
    """Export technologies from the radar for another Nodus instance.

    Name, slug and summary always travel. The rest is chosen per content group:
    ``description``, ``links``, ``aliases``, ``placement``, ``maturity`` and
    ``images`` are on by default, ``scores`` and ``key_players`` only when asked
    for. People, users, projects, decisions, assessment notes, next steps,
    challenges, peer references and history are never included, and neither is
    a technology that is off the radar or flagged not for external publication.

    Parameters
    ----------
    payload : ShareExportRequest | None
        Topic slugs to share (default: the whole radar), content groups to
        include, and the organisation to name as the source.
    dry_run : bool
        When true, return what would be shared and its size, without the content.

    Returns
    -------
    TechnologyShareEnvelope | ShareExportPreview
        The share accepted by ``POST /manage/import/technologies``, or its preview.
    """
    request = payload or ShareExportRequest()
    internal, unavailable = group_availability(session, user)
    content = resolve_content(request.include, internal, unavailable)
    selection, excluded, requested = resolve_selection(session, request.slugs)
    try:
        envelope = build_export(
            session, selection, content, request.source or default_source(session)
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Select fewer technologies or leave out images. {exc.errors()[0]['msg']}",
        ) from exc

    if dry_run:
        return preview_export(envelope, requested, excluded, content, internal, unavailable)

    logger.info(
        "technology share exported by %s: %d technologies, groups=%s",
        user.username,
        len(envelope.technologies),
        ",".join(envelope.content) or "none",
    )
    response.headers["Content-Disposition"] = 'attachment; filename="nodus-technology-share.json"'
    return envelope


@router.post("/import/technologies", response_model=TechnologyImportReport)
def import_technologies(
    payload: ShareImportRequest,
    session: SessionDep,
    user: AdminDep,
    dry_run: bool = Query(default=False),
) -> TechnologyImportReport:
    """Import (or preview) technologies shared by another Nodus instance.

    Creates the selected technologies that do not exist here yet. A technology
    recognised by name, alias or slug is never changed. New ones go onto the
    radar in the shared ring when their segment is mapped to a local one or
    created on request, and into the Backlog otherwise.

    Parameters
    ----------
    payload : ShareImportRequest
        The share and the import options: which technologies and content
        groups to take, the placement mode, and a choice per file segment.
    dry_run : bool
        When true, report what would happen without writing.

    Returns
    -------
    TechnologyImportReport
        One row per technology and per file segment, totals and warnings.
    """
    try:
        if dry_run:
            return plan_import(session, payload.share, payload.options)[0]
        user_id = None if is_synthetic_admin(user) else user.id
        report = apply_import(session, payload.share, payload.options, user_id=user_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    logger.info(
        "technology share imported by %s from %r: %d created, %d failed, %d already present",
        user.username,
        payload.share.source.name,
        report.created,
        report.failed,
        report.existing,
    )
    return report
