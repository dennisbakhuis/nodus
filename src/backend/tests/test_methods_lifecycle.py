"""Methods: archive, restore and delete, in the service and over the API."""

from __future__ import annotations

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.models.decision import ProjectProposal
from app.models.method import AuthorityBinding, Method, MethodVersion
from app.models.user import User, UserRole
from app.services import methods as svc
from app.services import projects as project_service
from app.services.teams import create_team
from tests.project_helpers import LOOP_KEY, loop_definition, new_project, publish_loop
from tests.test_methods_service import BUNDLED_KEY, minimal_definition

MakeUser = Callable[..., tuple[User, str]]


def _writer(make_user: MakeUser) -> User:
    user, _ = make_user(role=UserRole.Writer)
    return user


def _propose(session: Session, method: Method) -> None:
    session.add(ProjectProposal(method_id=method.id, title="An idea"))
    session.commit()


def test_delete_removes_the_method_its_versions_and_its_bindings(session: Session) -> None:
    method = publish_loop(session)
    svc.save_draft(session, method, svc.parse_document(loop_definition()))
    team = create_team(session, "Board")
    svc.set_bindings(session, method, [("board", team.id)])

    svc.delete_method(session, method)

    assert svc.find_method(session, LOOP_KEY) is None
    assert session.exec(select(MethodVersion)).all() == []
    assert session.exec(select(AuthorityBinding)).all() == []
    again = svc.import_definition(session, svc.parse_document(loop_definition()))
    assert again.version == 1


def test_delete_is_refused_while_a_project_uses_the_method(
    session: Session, make_user: MakeUser
) -> None:
    method = publish_loop(session)
    new_project(session, _writer(make_user))

    with pytest.raises(svc.MethodConflictError) as caught:
        svc.delete_method(session, method)

    assert "1 project(s) and 0 proposal(s)" in str(caught.value)
    assert svc.find_method(session, LOOP_KEY) is not None


def test_delete_is_refused_while_a_proposal_refers_to_the_method(session: Session) -> None:
    method = publish_loop(session)
    _propose(session, method)

    with pytest.raises(svc.MethodConflictError) as caught:
        svc.delete_method(session, method)

    assert "0 project(s) and 1 proposal(s)" in str(caught.value)
    assert len(session.exec(select(ProjectProposal)).all()) == 1


def test_archive_keeps_projects_running_and_closes_the_method_for_new_ones(
    session: Session, make_user: MakeUser
) -> None:
    method = publish_loop(session)
    writer = _writer(make_user)
    project = new_project(session, writer)

    svc.archive_method(session, method)

    assert method.archived_at is not None
    assert svc.list_methods(session) == []
    assert [m.key for m in svc.list_methods(session, include_archived=True)] == [LOOP_KEY]
    assert svc.published_method_keys(session) == set()
    assert project_service.published_methods(session) == []
    with pytest.raises(project_service.ProjectInputError):
        new_project(session, writer, title="Another")
    assert session.get(type(project), project.id) is not None
    assert svc.published_of(session, method) is not None


def test_an_archived_method_cannot_be_changed_until_it_is_restored(session: Session) -> None:
    method = publish_loop(session)
    svc.save_draft(session, method, svc.parse_document(loop_definition()))
    svc.archive_method(session, method)
    definition = svc.parse_document(loop_definition())

    with pytest.raises(svc.MethodConflictError, match="restore it first"):
        svc.save_draft(session, method, definition)
    with pytest.raises(svc.MethodConflictError, match="restore it first"):
        svc.import_definition(session, definition)
    with pytest.raises(svc.MethodConflictError, match="restore it first"):
        svc.publish_version(session, method, 2)
    with pytest.raises(svc.MethodConflictError, match="already archived"):
        svc.archive_method(session, method)

    svc.restore_method(session, method)

    assert method.archived_at is None
    assert svc.publish_version(session, method, 2).status == "published"
    with pytest.raises(svc.MethodConflictError, match="not archived"):
        svc.restore_method(session, method)


def test_the_bundled_method_does_not_return_after_the_last_method_is_deleted(
    session: Session,
) -> None:
    assert svc.seed_bundled_method(session) is not None
    svc.delete_method(session, svc.get_method(session, BUNDLED_KEY))

    assert svc.seed_bundled_method(session) is None
    assert session.exec(select(Method)).all() == []


def test_a_database_that_already_has_a_method_is_never_seeded(session: Session) -> None:
    method = publish_loop(session)

    assert svc.seed_bundled_method(session) is None
    svc.delete_method(session, method)

    assert svc.seed_bundled_method(session) is None
    assert session.exec(select(Method)).all() == []


def test_api_deletes_an_unused_method(client: TestClient) -> None:
    client.post("/api/methods/import", json={"definition": minimal_definition()})

    listed = client.get("/api/methods").json()
    assert (listed[0]["proposal_count"], listed[0]["archived_at"]) == (0, None)
    assert client.delete("/api/methods/idea-check").status_code == 204
    assert client.get("/api/methods").json() == []
    assert client.get("/api/methods/idea-check").status_code == 404
    assert client.delete("/api/methods/idea-check").status_code == 404


def test_api_refuses_to_delete_a_method_in_use_and_archives_it(
    client: TestClient, session: Session, make_user: MakeUser
) -> None:
    method = publish_loop(session)
    new_project(session, _writer(make_user))
    _propose(session, method)

    refused = client.delete(f"/api/methods/{LOOP_KEY}")
    assert refused.status_code == 409
    assert "archive it instead" in refused.json()["detail"]

    archived = client.post(f"/api/methods/{LOOP_KEY}/archive")
    assert archived.status_code == 200
    body = archived.json()
    assert body["archived_at"] is not None
    assert (body["project_count"], body["proposal_count"]) == (1, 1)
    assert client.post(f"/api/methods/{LOOP_KEY}/archive").status_code == 409

    assert client.get("/api/methods").json() == []
    assert [m["key"] for m in client.get("/api/methods?include_archived=true").json()] == [LOOP_KEY]
    assert client.get(f"/api/methods/{LOOP_KEY}/published").status_code == 200
    draft = client.put(f"/api/methods/{LOOP_KEY}/draft", json={"definition": loop_definition()})
    assert draft.status_code == 409
    imported = client.post("/api/methods/import", json={"definition": loop_definition()})
    assert imported.status_code == 409

    restored = client.post(f"/api/methods/{LOOP_KEY}/restore")
    assert restored.status_code == 200
    assert restored.json()["archived_at"] is None
    assert client.post(f"/api/methods/{LOOP_KEY}/restore").status_code == 409
    assert [m["key"] for m in client.get("/api/methods").json()] == [LOOP_KEY]


@pytest.mark.parametrize("role", [UserRole.Reader, UserRole.Writer])
@pytest.mark.parametrize(
    ("verb", "path"),
    [
        ("DELETE", f"/api/methods/{LOOP_KEY}"),
        ("POST", f"/api/methods/{LOOP_KEY}/archive"),
        ("POST", f"/api/methods/{LOOP_KEY}/restore"),
    ],
)
def test_only_admins_archive_restore_and_delete(
    role: UserRole,
    verb: str,
    path: str,
    anon_client: TestClient,
    session: Session,
    make_user: MakeUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import config

    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    publish_loop(session)
    _, token = make_user(role=role)

    assert anon_client.request(verb, path).status_code == 401
    resp = anon_client.request(verb, path, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 403
    assert svc.get_method(session, LOOP_KEY).archived_at is None


def test_archived_methods_are_listed_for_admins_only(
    anon_client: TestClient,
    session: Session,
    make_user: MakeUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import config
    from tests.project_helpers import enable_funnel

    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    svc.archive_method(session, publish_loop(session))
    enable_funnel(session)
    _, reader = make_user(role=UserRole.Reader)
    _, admin = make_user(role=UserRole.Admin)

    def listed(token: str) -> list[str]:
        resp = anon_client.get(
            "/api/methods?include_archived=true", headers={"Authorization": f"Bearer {token}"}
        )
        assert resp.status_code == 200, resp.text
        return [m["key"] for m in resp.json()]

    assert listed(reader) == []
    assert listed(admin) == [LOOP_KEY]
