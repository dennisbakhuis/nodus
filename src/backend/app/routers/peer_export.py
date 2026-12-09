"""POST /manage/export/peer-references — the peer-reference share as an API call."""

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

from app.auth import ReaderDep
from app.db import SessionDep
from app.schemas.peer_import import PeerImportPayload, PeerImportSource
from app.services.peer_export import build_peer_export

router = APIRouter(prefix="/manage/export", tags=["management-peer-import"])


class PeerExportRequest(BaseModel):
    """Who the export appears as, and optionally which topics it covers."""

    source: PeerImportSource
    slugs: list[str] | None = Field(default=None, max_length=5000)


@router.post("/peer-references", response_model=PeerImportPayload)
def export_peer_references(
    payload: PeerExportRequest,
    response: Response,
    session: SessionDep,
    user: ReaderDep,
) -> PeerImportPayload:
    """Export how this radar classifies its topics, for import as peer references.

    Each topic carries its name, ring, segment, time to mainstream and summary.
    Topics flagged not for external publication are always left out.

    Parameters
    ----------
    payload : PeerExportRequest
        The organisation and source name to appear as, and optional topic
        slugs. Without slugs, every technology on the radar is exported.

    Returns
    -------
    PeerImportPayload
        Payload accepted by ``POST /manage/import/peer-references``.
    """
    response.headers["Content-Disposition"] = 'attachment; filename="nodus-peer-reference.json"'
    return build_peer_export(session, user, payload.source, payload.slugs)
