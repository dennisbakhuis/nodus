"""Funnel API: where projects and the radar meet.

Evidence per technology, cycle project activity, the advisory mismatch list,
initiative links and conversion, and nominating a technology from a project.
Projects only ever inform the radar; nothing here changes a ring.
"""

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field

from app.db import SessionDep
from app.models.cycle import Cycle
from app.routers.funnel import FunnelUser, project_or_404, service_errors
from app.services import project_radar as radar
from app.services import project_views as views
from app.services import projects as svc

router = APIRouter(prefix="/funnel", tags=["funnel-radar"])

Json = dict[str, Any]


class InitiativeBody(BaseModel):
    """The initiative to link."""

    initiative_id: uuid.UUID


class ConvertBody(BaseModel):
    """Optional overrides when converting an initiative into a project."""

    method_key: str | None = Field(default=None, max_length=64)
    track_key: str | None = Field(default=None, max_length=64)
    relevance: str | None = Field(default=None, max_length=500)
    title: str | None = Field(default=None, min_length=1, max_length=200)


class NominateBody(BaseModel):
    """A technology the radar does not have yet."""

    name: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=1000)
    relevance: str = Field(min_length=1, max_length=500)


def _require_writer(user: FunnelUser) -> None:
    if not svc.is_writer(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Writer role required")


@router.get("/technologies/{technology_id}/evidence")
def technology_evidence(technology_id: uuid.UUID, session: SessionDep, _user: FunnelUser) -> Json:
    """Return the linked projects of a technology as read-only evidence."""
    with service_errors(session):
        return radar.technology_evidence(session, technology_id)


@router.get("/cycles/{cycle_id}/project-activity")
def cycle_project_activity(cycle_id: uuid.UUID, session: SessionDep, _user: FunnelUser) -> Json:
    """Return project activity of a cycle period for technologies on the radar."""
    cycle = session.get(Cycle, cycle_id)
    if cycle is None:
        raise HTTPException(status_code=404, detail="Cycle not found")
    return radar.project_activity(session, cycle)


@router.get("/radar-mismatches")
def radar_mismatches(session: SessionDep, user: FunnelUser) -> Json:
    """Return technologies whose ring and project activity look inconsistent (advice only)."""
    _require_writer(user)
    items = radar.radar_mismatches(session)
    return {"items": items, "total": len(items)}


@router.get("/projects/{identifier}/initiatives")
def project_initiatives(identifier: str, session: SessionDep, _user: FunnelUser) -> list[Json]:
    """Return the initiatives linked to a project."""
    return radar.list_project_initiatives(session, project_or_404(session, identifier))


@router.post("/projects/{identifier}/initiatives", status_code=status.HTTP_201_CREATED)
def link_initiative(
    identifier: str, body: InitiativeBody, session: SessionDep, user: FunnelUser
) -> list[Json]:
    """Link an existing initiative to a project."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        radar.link_initiative(session, project, user, body.initiative_id)
    return radar.list_project_initiatives(session, project)


@router.delete("/projects/{identifier}/initiatives/{initiative_id}")
def unlink_initiative(
    identifier: str, initiative_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> list[Json]:
    """Remove the link between an initiative and a project."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        radar.unlink_initiative(session, project, user, initiative_id)
    return radar.list_project_initiatives(session, project)


@router.post("/initiatives/{initiative_id}/convert", status_code=status.HTTP_201_CREATED)
def convert_initiative(
    initiative_id: uuid.UUID, body: ConvertBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Create a project from an initiative; the initiative itself is left untouched."""
    _require_writer(user)
    with service_errors(session):
        project = radar.convert_initiative(
            session, user, initiative_id, radar.ConvertInput(**body.model_dump())
        )
        definition = svc.Definitions(session).of(project)
        return {
            "project": {
                "identifier": project.identifier,
                "title": project.title,
                "phase_key": project.phase_key,
                "phase_label": svc.phase_label(definition, project.phase_key),
                "status": project.status,
            },
            "initiative_id": initiative_id,
        }


@router.post("/projects/{identifier}/nominate-technology", status_code=status.HTTP_201_CREATED)
def nominate_technology(
    identifier: str, body: NominateBody, session: SessionDep, user: FunnelUser
) -> Json:
    """Create a Backlog technology for curators to triage and link the project to it."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        radar.nominate_technology(
            session,
            project,
            user,
            name=body.name,
            summary=body.summary,
            relevance=body.relevance,
        )
    return views.project_detail(session, project, user)
