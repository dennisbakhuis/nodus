"""Funnel API for the portfolio: strategic priorities, the overview, similar items and pairing.

Same access gate as :mod:`app.routers.funnel`: every route needs an internal
account that may view the funnel. Managing the priority list needs an admin;
linking a project needs edit rights on it; adding a second stream needs edit
rights and the right to create projects. Those rules live in the services.
"""

import uuid
from typing import Any

from fastapi import APIRouter, Query, Response, status
from pydantic import BaseModel, Field

from app.db import SessionDep
from app.routers.funnel import FunnelUser, project_or_404, service_errors
from app.services import project_overview, project_pairing, project_similar
from app.services import project_views as views
from app.services import strategic_priorities as priorities

router = APIRouter(prefix="/funnel", tags=["funnel"])

Json = dict[str, Any]


class PriorityBody(BaseModel):
    """A new strategic priority."""

    name: str = Field(min_length=1, max_length=priorities.MAX_NAME)
    description: str | None = Field(default=None, max_length=priorities.MAX_DESCRIPTION)


class PriorityPatch(BaseModel):
    """Partial update of a strategic priority."""

    name: str | None = Field(default=None, min_length=1, max_length=priorities.MAX_NAME)
    description: str | None = Field(default=None, max_length=priorities.MAX_DESCRIPTION)
    sort_order: int | None = Field(default=None, ge=0, le=100_000)
    archived: bool | None = None


class ContributionBody(BaseModel):
    """How the project contributes to a strategic priority."""

    contribution: str = Field(default="", max_length=priorities.MAX_CONTRIBUTION)


class PairBody(BaseModel):
    """The track of the second stream, and optionally its title."""

    track_key: str = Field(min_length=1, max_length=64)
    title: str | None = Field(default=None, max_length=200)


@router.get("/strategic-priorities")
def list_priorities(session: SessionDep, _user: FunnelUser, include_archived: bool = False) -> Json:
    """Return the strategic priorities, by sort order then name."""
    return {"items": priorities.list_priorities(session, include_archived=include_archived)}


@router.post("/strategic-priorities", status_code=status.HTTP_201_CREATED)
def create_priority(payload: PriorityBody, session: SessionDep, user: FunnelUser) -> Json:
    """Add a strategic priority (admins)."""
    with service_errors(session):
        row = priorities.create_priority(
            session, user, name=payload.name, description=payload.description
        )
    return priorities.one_dict(session, row)


@router.patch("/strategic-priorities/{priority_id}")
def update_priority(
    priority_id: uuid.UUID, payload: PriorityPatch, session: SessionDep, user: FunnelUser
) -> Json:
    """Rename, describe, reorder, archive or restore a strategic priority (admins)."""
    changes = {key: getattr(payload, key) for key in payload.model_fields_set}
    with service_errors(session):
        row = priorities.get_priority(session, priority_id)
        priorities.update_priority(session, user, row, changes)
    return priorities.one_dict(session, row)


@router.delete("/strategic-priorities/{priority_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_priority(priority_id: uuid.UUID, session: SessionDep, user: FunnelUser) -> Response:
    """Delete a strategic priority no project links to (admins)."""
    with service_errors(session):
        priorities.delete_priority(session, user, priorities.get_priority(session, priority_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/projects/{identifier}/strategic-priorities/{priority_id}")
def link_priority(
    identifier: str,
    priority_id: uuid.UUID,
    payload: ContributionBody,
    session: SessionDep,
    user: FunnelUser,
) -> Json:
    """Link the project to a strategic priority, or change its contribution line (editors)."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        priorities.link_project(session, project, user, priority_id, payload.contribution)
    return views.project_detail(session, project, user)


@router.delete("/projects/{identifier}/strategic-priorities/{priority_id}")
def unlink_priority(
    identifier: str, priority_id: uuid.UUID, session: SessionDep, user: FunnelUser
) -> Json:
    """Remove the project's link to a strategic priority (editors)."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        priorities.unlink_project(session, project, user, priority_id)
    return views.project_detail(session, project, user)


@router.post("/projects/{identifier}/pair", status_code=status.HTTP_201_CREATED)
def add_pair(identifier: str, payload: PairBody, session: SessionDep, user: FunnelUser) -> Json:
    """Start the second stream of a project on another track; returns the new project."""
    project = project_or_404(session, identifier)
    with service_errors(session):
        partner = project_pairing.add_pair(
            session, project, user, track_key=payload.track_key, title=payload.title
        )
    return views.project_detail(session, partner, user)


@router.get("/overview")
def overview(
    session: SessionDep,
    _user: FunnelUser,
    method: str | None = Query(default=None, max_length=64),
) -> Json:
    """Return the portfolio overview of one process, by default the one with most projects."""
    with service_errors(session):
        return project_overview.overview(session, method)


@router.get("/similar")
def similar(
    session: SessionDep,
    user: FunnelUser,
    title: str = Query(default="", max_length=200),
    summary: str = Query(default="", max_length=2000),
    exclude: str | None = Query(default=None, max_length=40),
) -> Json:
    """Return up to five projects and visible submitted proposals that look like the title."""
    return {
        "items": project_similar.similar_items(
            session, user, title=title, summary=summary, exclude=exclude
        )
    }
