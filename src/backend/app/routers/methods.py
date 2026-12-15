"""Methods: list, read, validate, import, draft, publish, export, bindings, migration,
archive, restore and delete.

Reading needs an internal account that may view the funnel; admins may always
read, so they can set a method up while the funnel is off. Every change needs
an admin. Draft versions and the notes for editors in a definition are for
admins only: other readers get 404 for a draft and definitions without notes.
"""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlmodel import select

from app.auth import AdminDep, ReaderDep
from app.db import SessionDep
from app.models.method import Method, MethodVersion, MethodVersionStatus
from app.models.project import Project
from app.models.user import User, UserRole
from app.schemas.method import MethodDefinition
from app.services import method_migration as migration
from app.services import methods as method_service
from app.services.method_migration import (
    MappingIncompleteError,
    MigrationMapping,
    MigrationPreview,
    MigrationRequiredError,
    MigrationResult,
    Need,
    ProjectRef,
    Strategy,
)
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


def _is_admin(user: User) -> bool:
    return user.role == UserRole.Admin.value


def require_method_reader(session: SessionDep, user: ReaderDep) -> User:
    """Allow internal accounts that may view the funnel, and admins always; else 403."""
    if _is_admin(user) or can_view_funnel(session, user):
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


class VersionCountRead(BaseModel):
    """How many projects are pinned to a version (archived included) and how many run."""

    version: int
    count: int
    running: int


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
    proposal_count: int = 0
    archived_at: datetime | None = None
    projects_by_version: list[VersionCountRead] = []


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


class MappingBody(BaseModel):
    """Where projects go for phases, tracks and paths the target version lacks; null clears."""

    phases: dict[str, str] = Field(default_factory=dict, max_length=200)
    tracks: dict[str, str | None] = Field(default_factory=dict, max_length=200)
    paths: dict[str, str | None] = Field(default_factory=dict, max_length=200)

    def to_mapping(self) -> MigrationMapping:
        """Return the service form of the mapping."""
        return MigrationMapping(phases=self.phases, tracks=self.tracks, paths=self.paths)


class PublishBody(BaseModel):
    """POST body for publishing a draft; a breaking change for running projects needs a strategy."""

    change_summary: str | None = Field(default=None, max_length=4000)
    strategy: Literal["new_projects_only", "migrate"] | None = None
    mapping: MappingBody | None = None


class MigrateBody(BaseModel):
    """POST body for moving projects to the published version."""

    mapping: MappingBody | None = None


class ProjectRefRead(BaseModel):
    """A project with the labels of the version it is on."""

    identifier: str
    title: str
    status: str
    version: int
    phase_key: str
    phase_label: str | None = None
    track_key: str | None = None
    paths: dict[str, str]


class AttemptRefRead(BaseModel):
    """An open or draft attempt that holds a project on its version."""

    checkpoint_key: str | None = None
    status: str


class WaitingRead(ProjectRefRead):
    """A project that moves once its open or draft attempt is decided or withdrawn."""

    attempts: list[AttemptRefRead]


class NeedRead(BaseModel):
    """A key the target version lacks and the projects in it."""

    key: str
    label: str
    group_key: str | None = None
    projects: list[str]


class NeedsRead(BaseModel):
    """Keys that need a mapping, per kind."""

    phases: list[NeedRead]
    tracks: list[NeedRead]
    paths: list[NeedRead]


class RunningCountRead(BaseModel):
    """Running projects on one version."""

    version: int
    count: int


class MigrationPreviewRead(BaseModel):
    """What publishing or migrating means for running projects."""

    method_key: str
    from_version: int | None = None
    to_version: int
    compatible: bool
    changes: list[ChangeRead]
    running_by_version: list[RunningCountRead]
    candidates: int
    would_move: list[str]
    waiting: list[WaitingRead]
    needs: NeedsRead
    fields_set_aside: list[NeedRead]
    strategy_required: bool


class MigrationResultRead(BaseModel):
    """Projects moved now and projects waiting for an open attempt."""

    to_version: int
    strategy: str
    upgraded: list[str]
    migrated: list[str]
    waiting: list[str]


class PublishResult(VersionDetail):
    """The published version and what happened to running projects."""

    migration: MigrationResultRead


class ProjectVersionRead(BaseModel):
    """A version that projects are on, with its running projects."""

    version: int
    status: str
    current: bool
    running: int
    ended: int
    projects: list[ProjectRefRead]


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


def _method_summary(session: SessionDep, method: Method, *, admin: bool) -> MethodSummary:
    """Summarise a method; the draft and its count are left out unless ``admin``."""
    draft = method_service.draft_of(session, method)
    hidden_drafts = 1 if draft is not None and not admin else 0
    return MethodSummary(
        id=method.id,
        key=method.key,
        name=method.name,
        description=method.description,
        published_version=_summary(method_service.published_of(session, method)),
        draft_version=_summary(draft if admin else None),
        version_count=method_service.version_count(session, method) - hidden_drafts,
        project_count=method_service.project_count(session, method),
        proposal_count=method_service.proposal_count(session, method),
        archived_at=method.archived_at,
        projects_by_version=[
            VersionCountRead(version=c.version, count=c.count, running=c.running)
            for c in method_service.projects_by_version(session, method)
        ],
    )


def _method_detail(session: SessionDep, method: Method, *, admin: bool) -> MethodDetail:
    summary = _method_summary(session, method, admin=admin)
    versions = [
        _summary(v)
        for v in method_service.versions_of(session, method)
        if admin or v.status != MethodVersionStatus.Draft.value
    ]
    return MethodDetail(**summary.model_dump(), versions=[v for v in versions if v is not None])


def _detail(
    session: SessionDep, method: Method, version: MethodVersion, *, editor_notes: bool = True
) -> VersionDetail:
    summary = _summary(version)
    assert summary is not None
    return VersionDetail(
        **summary.model_dump(),
        method_key=method.key,
        method_name=method.name,
        definition=method_service.definition_json(version, editor_notes=editor_notes),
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


def _ref(ref: ProjectRef) -> ProjectRefRead:
    return ProjectRefRead(
        identifier=ref.identifier,
        title=ref.title,
        status=ref.status,
        version=ref.version,
        phase_key=ref.phase_key,
        phase_label=ref.phase_label,
        track_key=ref.track_key,
        paths=ref.paths,
    )


def _needs(needs: list[Need]) -> list[NeedRead]:
    return [
        NeedRead(key=n.key, label=n.label, group_key=n.group_key, projects=list(n.projects))
        for n in needs
    ]


def _preview(preview: MigrationPreview) -> MigrationPreviewRead:
    return MigrationPreviewRead(
        method_key=preview.method_key,
        from_version=preview.from_version.version if preview.from_version is not None else None,
        to_version=preview.to_version.version,
        compatible=preview.comparison.compatible,
        changes=[ChangeRead(**c) for c in migration.change_dicts(preview.comparison.changes)],
        running_by_version=[
            RunningCountRead(version=v, count=c) for v, c in preview.running_by_version
        ],
        candidates=len(preview.candidates),
        would_move=preview.would_move,
        waiting=[
            WaitingRead(
                **_ref(w.project).model_dump(),
                attempts=[AttemptRefRead(checkpoint_key=k, status=st) for k, st in w.attempts],
            )
            for w in preview.waiting
        ],
        needs=NeedsRead(
            phases=_needs(preview.needs_phases),
            tracks=_needs(preview.needs_tracks),
            paths=_needs(preview.needs_paths),
        ),
        fields_set_aside=_needs(preview.fields_set_aside),
        strategy_required=preview.strategy_required,
    )


def _result(result: MigrationResult) -> MigrationResultRead:
    return MigrationResultRead(
        to_version=result.to_version,
        strategy=result.strategy.value,
        upgraded=result.upgraded,
        migrated=result.migrated,
        waiting=result.waiting,
    )


def _strategy_required(exc: MigrationRequiredError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "detail": str(exc),
            "code": "strategy_required",
            "preview": _preview(exc.preview).model_dump(mode="json"),
        },
    )


def _mapping_incomplete(exc: MappingIncompleteError) -> JSONResponse:
    missing = NeedsRead(
        phases=_needs(exc.phases), tracks=_needs(exc.tracks), paths=_needs(exc.paths)
    )
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "detail": str(exc),
            "code": "mapping_incomplete",
            "missing": missing.model_dump(mode="json"),
            "invalid": exc.invalid,
        },
    )


def _conflict(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))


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


def _readable_version_or_404(
    session: SessionDep, method: Method, number: int, user: User
) -> MethodVersion:
    """Return a version the caller may read; a draft is hidden from everyone but admins."""
    version = _version_or_404(session, method, number)
    if version.status == MethodVersionStatus.Draft.value and not _is_admin(user):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Version {number} of method '{method.key}' not found",
        )
    return version


@router.get("", response_model=list[MethodSummary])
def list_methods(
    session: SessionDep, user: MethodReaderDep, include_archived: bool = False
) -> list[MethodSummary]:
    """Return the methods ordered by name; archived ones only for an admin who asks."""
    rows = method_service.list_methods(
        session, include_archived=include_archived and _is_admin(user)
    )
    return [_method_summary(session, m, admin=_is_admin(user)) for m in rows]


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
    """Store a definition as the draft of its method (created when new); optionally publish it.

    409 when the method with this key is archived.
    """
    definition = _parse(payload.definition)
    try:
        version = method_service.import_definition(
            session, definition, publish=payload.publish, actor=admin
        )
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    except MethodPublishBlockedError as exc:
        return _blocked(exc)
    except MigrationRequiredError as exc:
        return _strategy_required(exc)
    method = method_service.get_method(session, definition.meta.key)
    return _detail(session, method, version)


@router.get("/{key}", response_model=MethodDetail)
def get_method(key: str, session: SessionDep, user: MethodReaderDep) -> MethodDetail:
    """Return a method with its versions, newest first; a draft is shown to admins only."""
    return _method_detail(session, _method_or_404(session, key), admin=_is_admin(user))


@router.delete("/{key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_method(key: str, session: SessionDep, _admin: AdminDep) -> Response:
    """Delete a method with its versions and bindings; 409 when a project or proposal uses it."""
    method = _method_or_404(session, key)
    try:
        method_service.delete_method(session, method)
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{key}/archive", response_model=MethodDetail)
def archive_method(key: str, session: SessionDep, _admin: AdminDep) -> MethodDetail:
    """Close a method for new projects and proposals; 409 when it is already archived."""
    method = _method_or_404(session, key)
    try:
        method_service.archive_method(session, method)
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    return _method_detail(session, method, admin=True)


@router.post("/{key}/restore", response_model=MethodDetail)
def restore_method(key: str, session: SessionDep, _admin: AdminDep) -> MethodDetail:
    """Open an archived method again; 409 when it is not archived."""
    method = _method_or_404(session, key)
    try:
        method_service.restore_method(session, method)
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    return _method_detail(session, method, admin=True)


@router.get("/{key}/published", response_model=VersionDetail)
def get_published(key: str, session: SessionDep, user: MethodReaderDep) -> VersionDetail:
    """Return the published version; 404 when the method has none."""
    method = _method_or_404(session, key)
    version = method_service.published_of(session, method)
    if version is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Method '{key}' has no published version",
        )
    return _detail(session, method, version, editor_notes=_is_admin(user))


@router.get("/{key}/versions/{version}", response_model=VersionDetail)
def get_version(
    key: str, version: int, session: SessionDep, user: MethodReaderDep
) -> VersionDetail:
    """Return one version with its definition and issues; drafts only for admins."""
    method = _method_or_404(session, key)
    row = _readable_version_or_404(session, method, version, user)
    return _detail(session, method, row, editor_notes=_is_admin(user))


@router.get("/{key}/versions/{version}/export")
def export_version(key: str, version: int, session: SessionDep, user: MethodReaderDep) -> Response:
    """Download one version as a method file; drafts and notes for editors only for admins."""
    from app.main import APP_VERSION

    method = _method_or_404(session, key)
    row = _readable_version_or_404(session, method, version, user)
    filename = method_service.export_filename(method, row)
    return Response(
        content=method_service.export_document(row, APP_VERSION, editor_notes=_is_admin(user)),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.put("/{key}/draft", response_model=VersionDetail)
def save_draft(
    key: str, payload: DefinitionBody, session: SessionDep, admin: AdminDep
) -> VersionDetail:
    """Create or replace the draft; ``meta.key`` must equal ``key``. 409 when archived."""
    method = _method_or_404(session, key)
    definition = _parse(payload.definition)
    try:
        draft = method_service.save_draft(session, method, definition, actor=admin)
    except MethodInputError as exc:
        raise _schema_error([SchemaProblem(path="meta.key", message=str(exc))]) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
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


@router.get("/{key}/versions/{version}/publish-preview", response_model=MigrationPreviewRead)
def publish_preview(
    key: str, version: int, session: SessionDep, _admin: AdminDep
) -> MigrationPreviewRead:
    """Show what publishing the draft means for running projects; 409 when not the draft."""
    method = _method_or_404(session, key)
    try:
        return _preview(migration.publish_preview(session, method, version))
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc


@router.post("/{key}/versions/{version}/publish", response_model=PublishResult)
def publish_version(
    key: str,
    version: int,
    session: SessionDep,
    admin: AdminDep,
    payload: PublishBody | None = None,
) -> PublishResult | Response:
    """Publish the draft and move running projects.

    409 with the issues when the draft has errors; 409 with a preview when the
    change is breaking for running projects and no strategy is given; 422 when a
    ``migrate`` mapping misses affected projects.
    """
    method = _method_or_404(session, key)
    body = payload or PublishBody()
    try:
        published, result = method_service.publish_with_migration(
            session,
            method,
            version,
            change_summary=body.change_summary,
            actor=admin,
            strategy=Strategy(body.strategy) if body.strategy is not None else None,
            mapping=body.mapping.to_mapping() if body.mapping is not None else None,
        )
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    except MethodPublishBlockedError as exc:
        return _blocked(exc)
    except MigrationRequiredError as exc:
        return _strategy_required(exc)
    except MappingIncompleteError as exc:
        return _mapping_incomplete(exc)
    detail = _detail(session, method, published)
    return PublishResult(**detail.model_dump(), migration=_result(result))


@router.get("/{key}/project-versions", response_model=list[ProjectVersionRead])
def project_versions(
    key: str, session: SessionDep, _user: MethodReaderDep
) -> list[ProjectVersionRead]:
    """List the versions projects are on, with their running projects; newest first."""
    method = _method_or_404(session, key)
    published = method_service.published_of(session, method)
    return [
        ProjectVersionRead(
            version=row.version,
            status=row.status,
            current=published is not None and row.id == published.id,
            running=running,
            ended=ended,
            projects=[_ref(ref) for ref in refs],
        )
        for row, running, ended, refs in migration.project_versions(session, method)
    ]


@router.get("/{key}/versions/{version}/migration-preview", response_model=MigrationPreviewRead)
def migration_preview(
    key: str, version: int, session: SessionDep, _admin: AdminDep
) -> MigrationPreviewRead:
    """Show what moving the running projects of an earlier version to the published one needs."""
    method = _method_or_404(session, key)
    try:
        return _preview(migration.migration_preview(session, method, version))
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc


@router.post("/{key}/versions/{version}/migrate", response_model=MigrationResultRead)
def migrate_version(
    key: str,
    version: int,
    session: SessionDep,
    admin: AdminDep,
    payload: MigrateBody | None = None,
) -> MigrationResultRead | Response:
    """Move the running projects of an earlier version to the published version."""
    method = _method_or_404(session, key)
    mapping = payload.mapping.to_mapping() if payload and payload.mapping else None
    try:
        result = migration.migrate_version(session, method, version, mapping, admin)
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    except MappingIncompleteError as exc:
        return _mapping_incomplete(exc)
    return _result(result)


@router.post("/{key}/projects/{identifier}/migrate", response_model=MigrationResultRead)
def migrate_project(
    key: str,
    identifier: str,
    session: SessionDep,
    admin: AdminDep,
    payload: MigrateBody | None = None,
) -> MigrationResultRead | Response:
    """Move one running project to the published version of its method."""
    method = _method_or_404(session, key)
    project = session.exec(
        select(Project).where(Project.identifier == identifier.strip().upper())
    ).first()
    if project is None or project.method_id != method.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Project '{identifier}' not found in method '{key}'",
        )
    mapping = payload.mapping.to_mapping() if payload and payload.mapping else None
    try:
        result = migration.migrate_project(session, method, project, mapping, admin)
    except MethodNotFoundError as exc:
        raise _not_found(exc) from exc
    except MethodConflictError as exc:
        raise _conflict(exc) from exc
    except MappingIncompleteError as exc:
        return _mapping_incomplete(exc)
    return _result(result)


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
