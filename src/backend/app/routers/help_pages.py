"""Help page overrides: read for every audience, write, reset and history for admins.

``GET /help/pages/{slug}`` never fails for a well-formed slug: a page without an
override, or one the caller may not read, comes back with ``markdown: null`` so
the client can ask for every page it shows. Which callers may read which page is
decided by :func:`app.services.help_pages.may_read`.
"""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.auth import AdminDep, OptionalUserDep
from app.db import SessionDep
from app.models.help_page import HelpPage, HelpPageRevision
from app.services import help_pages as svc
from app.services.help_pages import (
    HelpPageConflictError,
    HelpPageInputError,
    HelpPageNotFoundError,
    PageView,
)

router = APIRouter(prefix="/help", tags=["help"])

Slug = Annotated[str, Path(pattern=svc.SLUG_PATTERN, max_length=80)]


class HelpPageRead(BaseModel):
    """A help page override; ``markdown`` is null when the bundled default applies."""

    slug: str
    markdown: str | None
    base_hash: str | None
    updated_at: datetime | None
    updated_by_name: str | None


class HelpPageSummary(BaseModel):
    """One override in the admin list; ``size`` is the length of the markdown in characters."""

    slug: str
    updated_at: datetime
    updated_by_name: str | None
    base_hash: str | None
    size: int


class HelpPageWrite(BaseModel):
    """Body of a save. Leaving out ``base_hash`` keeps the stored one."""

    markdown: str
    base_hash: str | None = Field(default=None, max_length=svc.MAX_BASE_HASH_CHARS)
    expected_updated_at: datetime | None = None


class HelpPageRevisionRead(BaseModel):
    """One save or reset of a page; a reset holds the text it removed."""

    id: uuid.UUID
    slug: str
    number: int
    action: str
    markdown: str
    base_hash: str | None
    saved_at: datetime
    saved_by_name: str | None


def _read(view: PageView) -> HelpPageRead:
    return HelpPageRead(
        slug=view.slug,
        markdown=view.markdown,
        base_hash=view.base_hash,
        updated_at=view.updated_at,
        updated_by_name=view.updated_by_name,
    )


def _page(page: HelpPage) -> HelpPageRead:
    return _read(svc.view_of(page.slug, page))


def _revision(revision: HelpPageRevision) -> HelpPageRevisionRead:
    return HelpPageRevisionRead(
        id=revision.id,
        slug=revision.slug,
        number=revision.number,
        action=revision.action,
        markdown=revision.markdown,
        base_hash=revision.base_hash,
        saved_at=svc.as_utc(revision.saved_at),
        saved_by_name=revision.saved_by_name,
    )


def _invalid(exc: HelpPageInputError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": str(exc), "code": exc.code, "constructs": exc.constructs},
    )


def _conflict(slug: str, exc: HelpPageConflictError) -> JSONResponse:
    current = _read(svc.view_of(slug, exc.page))
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "detail": str(exc),
            "code": "help_page_conflict",
            "page": current.model_dump(mode="json"),
        },
    )


@router.get("/pages", response_model=list[HelpPageSummary])
def list_pages(session: SessionDep, _: AdminDep) -> list[HelpPageSummary]:
    """List every override, by slug."""
    return [
        HelpPageSummary(
            slug=page.slug,
            updated_at=svc.as_utc(page.updated_at),
            updated_by_name=page.updated_by_name,
            base_hash=page.base_hash,
            size=len(page.markdown),
        )
        for page in svc.list_pages(session)
    ]


@router.get("/pages/{slug}", response_model=HelpPageRead)
def read_page(slug: Slug, session: SessionDep, user: OptionalUserDep) -> HelpPageRead:
    """Return the override of a page; ``markdown`` is null when the caller may read none."""
    return _read(svc.read_page(session, user, slug))


@router.put(
    "/pages/{slug}",
    response_model=HelpPageRead,
    responses={409: {"description": "Changed since read"}, 422: {"description": "Refused"}},
)
def save_page(
    slug: Slug, body: HelpPageWrite, session: SessionDep, admin: AdminDep
) -> HelpPageRead | JSONResponse:
    """Save the override of a page; 409 with the current page when it changed meanwhile."""
    try:
        page = svc.save_page(
            session,
            slug,
            body.markdown,
            admin,
            base_hash=body.base_hash,
            keep_base_hash="base_hash" not in body.model_fields_set,
            expected_updated_at=body.expected_updated_at,
        )
    except HelpPageInputError as exc:
        session.rollback()
        return _invalid(exc)
    except HelpPageConflictError as exc:
        session.rollback()
        return _conflict(slug, exc)
    return _page(page)


@router.delete("/pages/{slug}", status_code=status.HTTP_204_NO_CONTENT)
def reset_page(slug: Slug, session: SessionDep, admin: AdminDep) -> Response:
    """Remove the override so the bundled default applies again."""
    svc.reset_page(session, slug, admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/pages/{slug}/revisions", response_model=list[HelpPageRevisionRead])
def list_revisions(slug: Slug, session: SessionDep, _: AdminDep) -> list[HelpPageRevisionRead]:
    """List the kept revisions of a page, newest first."""
    return [_revision(revision) for revision in svc.list_revisions(session, slug)]


@router.post(
    "/pages/{slug}/revisions/{revision_id}/restore",
    response_model=HelpPageRead,
    responses={404: {"description": "No such revision"}, 422: {"description": "Refused"}},
)
def restore_revision(
    slug: Slug, revision_id: uuid.UUID, session: SessionDep, admin: AdminDep
) -> HelpPageRead | JSONResponse:
    """Save the text of a revision as the current override."""
    try:
        page = svc.restore_revision(session, slug, revision_id, admin)
    except HelpPageNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except HelpPageInputError as exc:
        session.rollback()
        return _invalid(exc)
    return _page(page)
