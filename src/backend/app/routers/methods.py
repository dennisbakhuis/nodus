"""Methods: list, read, validate, import, draft, publish, export and authority bindings.

Reading needs an internal account that may view the funnel; admins may always
read, so they can set a method up while the funnel is off. Every change needs
an admin.
"""

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.auth import AdminDep, ReaderDep
from app.db import SessionDep
from app.models.method import Method, MethodVersion
from app.models.user import User, UserRole
from app.schemas.method import MethodDefinition
from app.services import methods as method_service
from app.services.method_validation import Issue
from app.services.methods import (
    MethodConflictError,
    MethodInputError,
    MethodNotFoundError,
    MethodPublishBlockedError,
    MethodSchemaError,
    SchemaProblem,
)
from app.services.visibility import can_view_funnel

router = APIRouter(prefix="/methods", tags=["methods"])


def require_method_reader(session: SessionDep, user: ReaderDep) -> User:
    """Allow internal accounts that may view the funnel, and admins always; else 403."""
    if user.role == UserRole.Admin.value or can_view_funnel(session, user):
        return user
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Funnel access required")


MethodReaderDep = Annotated[User, Depends(require_method_reader)]


class IssueRead(BaseModel):
    """A validation issue; errors block publishing."""

    severity: str
    code: str
    message: str
    path: str


class VersionSummary(BaseModel):
    """One version of a method, without its definition."""

    id: uuid.UUID
    version: int
    status: str
    label: str | None = None
    change_summary: str | None = None
    created_at: datetime
    created_by_name: str | None = None
    published_at: datetime | None = None
    published_by_name: str | None = None


class MethodSummary(BaseModel):
    """A method with its published and draft versions."""

    id: uuid.UUID
    key: str
    name: str
    description: str | None = None
    published_version: VersionSummary | None = None
    draft_version: VersionSummary | None = None
    version_count: int
    project_count: int


class MethodDetail(MethodSummary):
    """A method with every version, newest first."""

    versions: list[VersionSummary]


class VersionDetail(VersionSummary):
    """A version with its definition and its issues."""

    method_key: str
    method_name: str
    definition: dict[str, Any]
    issues: list[IssueRead]


class BindingRead(BaseModel):
    """An authority of a method and the team bound to it; role authorities have no team."""

    authority_key: str
    label: str
    kind: str
    team_id: uuid.UUID | None = None
    team_name: str | None = None


class ChangeRead(BaseModel):
    """One difference between the published version and a candidate."""

    kind: str
    path: str
    breaking: bool
    message: str


class ComparisonRead(BaseModel):
    """All differences against the published version."""

    compatible: bool
    changes: list[ChangeRead]


class ValidateResult(BaseModel):
    """Issues of a candidate definition and how it compares with the published version."""

    issues: list[IssueRead]
    method_exists: bool
    comparison: ComparisonRead | None = None


class DefinitionBody(BaseModel):
    """A request carrying a method definition."""

    definition: dict[str, Any]


class ImportBody(DefinitionBody):
    """POST body for an import; ``publish`` publishes at once when there are no errors."""

    publish: bool = False


class PublishBody(BaseModel):
    """POST body for publishing a draft."""

    change_summary: str | None = Field(default=None, max_length=4000)


class BindingItem(BaseModel):
    """One binding to set; a null team removes the binding."""

    authority_key: str = Field(max_length=64)
    team_id: uuid.UUID | None = None


class BindingsBody(BaseModel):
    """PUT body for authority bindings; authorities not listed keep their binding."""

    bindings: list[BindingItem] = Field(max_length=100)


def _issues(issues: list[Issue]) -> list[IssueRead]:
    return [IssueRead(**method_service.issue_dict(issue)) for issue in issues]


def _summary(version: MethodVersion | None) -> VersionSummary | None:
    if version is None:
        return None
    return VersionSummary(
        id=version.id,
        version=version.version,
        status=version.status,
        label=version.label,
        change_summary=version.change_summary,
        created_at=version.created_at,
        created_by_name=version.created_by_name,
        published_at=version.published_at,
        published_by_name=version.published_by_name,
    )


def _method_summary(session: SessionDep, method: Method) -> MethodSummary:
    return MethodSummary(
        id=method.id,
        key=method.key,
        name=method.name,
        description=method.description,
        published_version=_summary(method_service.published_of(session, method)),
        draft_version=_summary(method_service.draft_of(session, method)),
        version_count=method_service.version_count(session, method),
        project_count=method_service.project_count(session, method),
    )


def _detail(session: SessionDep, method: Method, version: MethodVersion) -> VersionDetail:
    summary = _summary(version)
    assert summary is not None
    return VersionDetail(
        **summary.model_dump(),
        method_key=method.key,
        method_name=method.name,
        definition=method_service.definition_json(version),
        issues=_issues(method_service.version_issues(session, method, version)),
    )


def _bindings(views: list[method_service.BindingView]) -> list[BindingRead]:
    return [
        BindingRead(
            authority_key=v.authority_key,
            label=v.label,
            kind=v.kind,
            team_id=v.team_id,
            team_name=v.team_name,
        )
        for v in views
    ]


def _not_found(exc: LookupError) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))


def _schema_error(problems: list[SchemaProblem]) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=[{"path": p.path, "message": p.message} for p in problems],
    )


def _blocked(exc: MethodPublishBlockedError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "detail": str(exc),
            "issues": [method_service.issue_dict(issue) for issue in exc.issues],
        },
    )


def _parse(raw: dict[str, Any]) -> MethodDefinition:
    try:
        return method_service.parse_document(raw)
    except MethodSchemaError as exc:
        raise _schema_error(exc.problems) from exc


def _method_or_404(session: SessionDep, key: str) -> Method:
    try:
        return method_service.get_method(session, key)
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc


def _version_or_404(session: SessionDep, method: Method, number: int) -> MethodVersion:
    try:
        return method_service.get_version(session, method, number)
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc


@router.get("", response_model=list[MethodSummary])
def list_methods(session: SessionDep, _user: MethodReaderDep) -> list[MethodSummary]:
    """Return every method that is not archived, ordered by name."""
    return [_method_summary(session, m) for m in method_service.list_methods(session)]


@router.post("/validate", response_model=ValidateResult)
def validate_method(
    payload: DefinitionBody, session: SessionDep, _admin: AdminDep
) -> ValidateResult:
    """Check a definition and compare it with the published version of the same key."""
    definition = _parse(payload.definition)
    method = method_service.find_method(session, definition.meta.key)
    comparison = method_service.compare_with_published(session, definition)
    return ValidateResult(
        issues=_issues(method_service.definition_issues(session, definition, method)),
        method_exists=method is not None,
        comparison=(
            ComparisonRead(
                compatible=comparison.compatible,
                changes=[
                    ChangeRead(kind=c.kind, path=c.path, breaking=c.breaking, message=c.message)
                    for c in comparison.changes
                ],
            )
            if comparison is not None
            else None
        ),
    )


@router.post("/import", response_model=VersionDetail, status_code=status.HTTP_201_CREATED)
def import_method(
    payload: ImportBody, session: SessionDep, admin: AdminDep
) -> VersionDetail | Response:
    """Store a definition as the draft of its method (created when new); optionally publish it."""
    definition = _parse(payload.definition)
    try:
        version = method_service.import_definition(
            session, definition, publish=payload.publish, actor=admin
        )
    except MethodPublishBlockedError as exc:
        return _blocked(exc)
    method = method_service.get_method(session, definition.meta.key)
    return _detail(session, method, version)


@router.get("/{key}", response_model=MethodDetail)
def get_method(key: str, session: SessionDep, _user: MethodReaderDep) -> MethodDetail:
    """Return a method with every version, newest first."""
    method = _method_or_404(session, key)
    summary = _method_summary(session, method)
    versions = [_summary(v) for v in method_service.versions_of(session, method)]
    return MethodDetail(**summary.model_dump(), versions=[v for v in versions if v is not None])


@router.get("/{key}/published", response_model=VersionDetail)
def get_published(key: str, session: SessionDep, _user: MethodReaderDep) -> VersionDetail:
    """Return the published version; 404 when the method has none."""
    method = _method_or_404(session, key)
    version = method_service.published_of(session, method)
    if version is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Method '{key}' has no published version",
        )
    return _detail(session, method, version)


@router.get("/{key}/versions/{version}", response_model=VersionDetail)
def get_version(
    key: str, version: int, session: SessionDep, _user: MethodReaderDep
) -> VersionDetail:
    """Return one version with its definition and issues."""
    method = _method_or_404(session, key)
    return _detail(session, method, _version_or_404(session, method, version))


@router.get("/{key}/versions/{version}/export")
def export_version(key: str, version: int, session: SessionDep, _user: MethodReaderDep) -> Response:
    """Download one version as a method file."""
    from app.main import APP_VERSION

    method = _method_or_404(session, key)
    row = _version_or_404(session, method, version)
    filename = method_service.export_filename(method, row)
    return Response(
        content=method_service.export_document(row, APP_VERSION),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.put("/{key}/draft", response_model=VersionDetail)
def save_draft(
    key: str, payload: DefinitionBody, session: SessionDep, admin: AdminDep
) -> VersionDetail:
    """Create or replace the draft; ``meta.key`` must equal ``key``."""
    method = _method_or_404(session, key)
    definition = _parse(payload.definition)
    try:
        draft = method_service.save_draft(session, method, definition, actor=admin)
    except MethodInputError as exc:
        raise _schema_error([SchemaProblem(path="meta.key", message=str(exc))]) from exc
    return _detail(session, method, draft)


@router.delete("/{key}/draft", status_code=status.HTTP_204_NO_CONTENT)
def delete_draft(key: str, session: SessionDep, _admin: AdminDep) -> Response:
    """Delete the draft; 404 when there is none."""
    method = _method_or_404(session, key)
    try:
        method_service.delete_draft(session, method)
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{key}/versions/{version}/publish", response_model=VersionDetail)
def publish_version(
    key: str,
    version: int,
    session: SessionDep,
    admin: AdminDep,
    payload: PublishBody | None = None,
) -> VersionDetail | Response:
    """Publish the draft; 409 with the issues when it has errors."""
    method = _method_or_404(session, key)
    try:
        published = method_service.publish_version(
            session,
            method,
            version,
            change_summary=payload.change_summary if payload is not None else None,
            actor=admin,
        )
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except MethodPublishBlockedError as exc:
        return _blocked(exc)
    return _detail(session, method, published)


@router.get("/{key}/bindings", response_model=list[BindingRead])
def get_bindings(key: str, session: SessionDep, _user: MethodReaderDep) -> list[BindingRead]:
    """Return the authorities of the published version (else the draft) and their teams."""
    method = _method_or_404(session, key)
    return _bindings(method_service.binding_views(session, method))


@router.put("/{key}/bindings", response_model=list[BindingRead])
def put_bindings(
    key: str, payload: BindingsBody, session: SessionDep, _admin: AdminDep
) -> list[BindingRead]:
    """Bind team authorities to teams; a null team unbinds, unlisted authorities stay.

    409 when an authority to unbind has open submissions waiting for it.
    """
    method = _method_or_404(session, key)
    try:
        views = method_service.set_bindings(
            session, method, [(b.authority_key, b.team_id) for b in payload.bindings]
        )
    except MethodConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except MethodInputError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _bindings(views)
