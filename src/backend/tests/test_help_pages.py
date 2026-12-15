"""Help page overrides: audience matrix, saves, resets, concurrency, validation and history."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.auth import synthetic_admin
from app.models.auth_session import AuthSession
from app.models.help_page import HelpPage, HelpPageRevision
from app.models.setting import Setting
from app.models.user import User, UserRole
from app.services import help_pages as svc
from app.services.help_pages import Audience
from app.services.visibility import FUNNEL_ENABLED_SETTING_KEY

MakeUser = Callable[..., tuple[User, str]]

CALLERS = ["anonymous", "public_reader", "reader_funnel_off", "reader", "writer", "admin"]
PUBLIC_CALLERS = {"anonymous", "public_reader"}
SLUGS = {"public": "radar", "internal": "manage-users", "projects": "projects-board"}

VISIBLE = {
    "public": set(CALLERS),
    "internal": {"reader_funnel_off", "reader", "writer", "admin"},
    "projects": {"reader", "writer", "admin"},
}

ADMIN_ONLY = {
    "anonymous": 401,
    "public_reader": 403,
    "reader_funnel_off": 403,
    "reader": 403,
    "writer": 403,
    "admin": 200,
}


@pytest.fixture(autouse=True)
def _auth_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(config.AUTH_DISABLED_VAR, raising=False)
    monkeypatch.delenv(config.PUBLIC_READER_DISABLED_VAR, raising=False)


def _set_funnel(session: Session, enabled: bool) -> None:
    row = session.exec(select(Setting).where(Setting.key == FUNNEL_ENABLED_SETTING_KEY)).first()
    if row is None:
        row = Setting(key=FUNNEL_ENABLED_SETTING_KEY, value="")
    row.value = "true" if enabled else "false"
    session.add(row)
    session.commit()


def _headers(caller: str, session: Session, make_user: MakeUser) -> dict[str, str]:
    _set_funnel(session, caller not in ("reader_funnel_off", "admin"))
    if caller == "anonymous":
        return {}
    role = "reader" if caller == "reader_funnel_off" else caller
    _, token = make_user(role=UserRole(role))
    return {"Authorization": f"Bearer {token}"}


def _admin(make_user: MakeUser) -> dict[str, str]:
    _, token = make_user(role=UserRole.Admin, first_name="Ada", last_name="Admin")
    return {"Authorization": f"Bearer {token}"}


def _put(
    client: TestClient, headers: dict[str, str], slug: str, markdown: str, **extra: Any
) -> Any:
    return client.put(
        f"/api/help/pages/{slug}", json={"markdown": markdown, **extra}, headers=headers
    )


@pytest.mark.parametrize(
    ("slug", "audience"),
    [
        ("radar", Audience.Public),
        ("default", Audience.Public),
        ("guide-methodology", Audience.Public),
        ("edit-technology", Audience.Public),
        ("manage", Audience.Internal),
        ("manage-users", Audience.Internal),
        ("manage-process", Audience.Projects),
        ("manage-process-editor", Audience.Projects),
        ("projects", Audience.Projects),
        ("projects-board", Audience.Projects),
        ("guide-funnel", Audience.Projects),
        ("guide-projects", Audience.Projects),
        ("funnel-project", Audience.Projects),
    ],
)
def test_audience_follows_the_slug(slug: str, audience: Audience) -> None:
    assert svc.audience_of(slug) is audience


@pytest.mark.parametrize("caller", CALLERS)
@pytest.mark.parametrize("kind", sorted(SLUGS))
def test_read_matrix(
    anon_client: TestClient, session: Session, make_user: MakeUser, caller: str, kind: str
) -> None:
    slug = SLUGS[kind]
    svc.save_page(session, slug, f"# Custom {kind}", synthetic_admin(), base_hash="h1")
    response = anon_client.get(
        f"/api/help/pages/{slug}", headers=_headers(caller, session, make_user)
    )
    assert response.status_code == 200
    body = response.json()
    assert body["slug"] == slug
    if caller in VISIBLE[kind]:
        assert body["markdown"] == f"# Custom {kind}"
        assert body["base_hash"] == "h1"
        assert body["updated_at"] is not None
        if caller in PUBLIC_CALLERS:
            assert body["updated_by_name"] is None
        else:
            assert body["updated_by_name"] == "Local Admin"
    else:
        assert body == {
            "slug": slug,
            "markdown": None,
            "base_hash": None,
            "updated_at": None,
            "updated_by_name": None,
        }


@pytest.mark.parametrize("caller", CALLERS)
def test_write_matrix(
    anon_client: TestClient, session: Session, make_user: MakeUser, caller: str
) -> None:
    headers = _headers(caller, session, make_user)
    expected = ADMIN_ONLY[caller]
    assert _put(anon_client, headers, "radar", "Hello").status_code == expected
    assert anon_client.get("/api/help/pages", headers=headers).status_code == expected
    assert (
        anon_client.get("/api/help/pages/radar/revisions", headers=headers).status_code == expected
    )
    deleted = anon_client.delete("/api/help/pages/radar", headers=headers)
    assert deleted.status_code == (204 if expected == 200 else expected)


def test_page_without_override_is_null(anon_client: TestClient) -> None:
    response = anon_client.get("/api/help/pages/radar")
    assert response.status_code == 200
    assert response.json()["markdown"] is None


@pytest.mark.parametrize("slug", ["Radar", "-radar", "radar_x", "a" * 81, "radar.md"])
def test_malformed_slug_is_refused(client: TestClient, slug: str) -> None:
    assert client.get(f"/api/help/pages/{slug}").status_code == 422
    assert client.put(f"/api/help/pages/{slug}", json={"markdown": "x"}).status_code == 422


def test_public_reader_disabled_refuses_anonymous(
    anon_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(config.PUBLIC_READER_DISABLED_VAR, "1")
    assert anon_client.get("/api/help/pages/radar").status_code == 401


def test_save_read_list_and_reset(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    saved = _put(anon_client, admin, "radar", "# Radar\n\nOurs.", base_hash="sha256:abc")
    assert saved.status_code == 200
    page = saved.json()
    assert page["markdown"] == "# Radar\n\nOurs."
    assert page["base_hash"] == "sha256:abc"
    assert page["updated_by_name"] == "Ada Admin"

    assert anon_client.get("/api/help/pages/radar").json()["markdown"] == "# Radar\n\nOurs."
    listed = anon_client.get("/api/help/pages", headers=admin).json()
    assert listed == [
        {
            "slug": "radar",
            "updated_at": page["updated_at"],
            "updated_by_name": "Ada Admin",
            "base_hash": "sha256:abc",
            "size": len("# Radar\n\nOurs."),
        }
    ]

    assert anon_client.delete("/api/help/pages/radar", headers=admin).status_code == 204
    assert anon_client.get("/api/help/pages/radar").json()["markdown"] is None
    assert anon_client.get("/api/help/pages", headers=admin).json() == []
    assert anon_client.delete("/api/help/pages/radar", headers=admin).status_code == 204


def test_base_hash_is_kept_when_left_out(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    _put(anon_client, admin, "radar", "One", base_hash="h1")
    assert _put(anon_client, admin, "radar", "Two").json()["base_hash"] == "h1"
    assert _put(anon_client, admin, "radar", "Three", base_hash=None).json()["base_hash"] is None


def test_stale_expected_updated_at_gives_409(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    first = _put(anon_client, admin, "radar", "One").json()
    second = _put(anon_client, admin, "radar", "Two", expected_updated_at=first["updated_at"])
    assert second.status_code == 200

    stale = _put(anon_client, admin, "radar", "Three", expected_updated_at=first["updated_at"])
    assert stale.status_code == 409
    body = stale.json()
    assert body["code"] == "help_page_conflict"
    assert body["page"]["markdown"] == "Two"
    assert body["page"]["updated_at"] == second.json()["updated_at"]
    assert anon_client.get("/api/help/pages/radar").json()["markdown"] == "Two"


def test_expected_updated_at_after_a_reset_gives_409(
    anon_client: TestClient, make_user: MakeUser
) -> None:
    admin = _admin(make_user)
    first = _put(anon_client, admin, "radar", "One").json()
    anon_client.delete("/api/help/pages/radar", headers=admin)
    stale = _put(anon_client, admin, "radar", "Two", expected_updated_at=first["updated_at"])
    assert stale.status_code == 409
    assert stale.json()["page"]["markdown"] is None


def test_naive_expected_updated_at_matches(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    first = _put(anon_client, admin, "radar", "One").json()
    naive = first["updated_at"].removesuffix("Z").removesuffix("+00:00")
    assert _put(anon_client, admin, "radar", "Two", expected_updated_at=naive).status_code == 200


@pytest.mark.parametrize(
    ("markdown", "code", "named"),
    [
        ("", "help_empty", None),
        ("  \n\t ", "help_empty", None),
        ("x" * (svc.MAX_MARKDOWN_CHARS + 1), "help_too_long", None),
        ("Look <script>alert(1)</script>", "help_unsupported_content", "<script>"),
        ('<img src="x" onerror="alert(1)">', "help_unsupported_content", '<img src="x"'),
        ("<!-- hidden -->", "help_unsupported_content", "<!--"),
        ("![x](https://x.test/a.png)", "help_unsupported_content", "https://x.test/a.png"),
        ("![x](/api/media/a.png)", "help_unsupported_content", "/api/media/a.png"),
        ("![x][r]\n\n[r]: https://x.test/a.png", "help_unsupported_content", "![x]["),
    ],
)
def test_invalid_markdown_gives_422(
    client: TestClient, markdown: str, code: str, named: str | None
) -> None:
    response = client.put("/api/help/pages/radar", json={"markdown": markdown})
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == code
    if named is not None:
        assert named in body["detail"]
    assert client.get("/api/help/pages/radar").json()["markdown"] is None


def test_html_and_image_are_both_named(client: TestClient) -> None:
    response = client.put(
        "/api/help/pages/radar", json={"markdown": "<b>x</b> ![y](https://x.test/y.png)"}
    )
    body = response.json()
    assert body["constructs"] == ["https://x.test/y.png", "<b>"]
    assert "https://x.test/y.png" in body["detail"]
    assert "<b>" in body["detail"]


@pytest.mark.parametrize(
    "markdown",
    [
        "![How a checkpoint decides](figure:checkpoint-rules)",
        "![Window](figure:objection-window?days=5)",
        "Use `<div>` in code, or a block:\n\n```\n<script>x</script>\n```",
        "When a < b and c > d, nothing is HTML. See [the radar](help:radar).",
        "x" * svc.MAX_MARKDOWN_CHARS,
    ],
)
def test_supported_markdown_is_saved(client: TestClient, markdown: str) -> None:
    assert client.put("/api/help/pages/radar", json={"markdown": markdown}).status_code == 200


def test_base_hash_is_capped(client: TestClient) -> None:
    response = client.put("/api/help/pages/radar", json={"markdown": "x", "base_hash": "h" * 81})
    assert response.status_code == 422


def test_revisions_record_saves_and_resets(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    _put(anon_client, admin, "radar", "One", base_hash="h1")
    _put(anon_client, admin, "radar", "Two")
    anon_client.delete("/api/help/pages/radar", headers=admin)
    _put(anon_client, admin, "tree", "Other page")

    revisions = anon_client.get("/api/help/pages/radar/revisions", headers=admin).json()
    assert [(r["action"], r["markdown"], r["number"]) for r in revisions] == [
        ("reset", "Two", 3),
        ("saved", "Two", 2),
        ("saved", "One", 1),
    ]
    assert all(r["slug"] == "radar" and r["saved_by_name"] == "Ada Admin" for r in revisions)
    assert revisions[0]["base_hash"] == "h1"


def test_revisions_are_capped_per_slug(client: TestClient, session: Session) -> None:
    for i in range(svc.REVISIONS_KEPT + 5):
        client.put("/api/help/pages/radar", json={"markdown": f"Version {i}"})
    client.put("/api/help/pages/tree", json={"markdown": "Tree"})

    revisions = client.get("/api/help/pages/radar/revisions").json()
    assert len(revisions) == svc.REVISIONS_KEPT
    assert revisions[0]["markdown"] == f"Version {svc.REVISIONS_KEPT + 4}"
    assert revisions[-1]["markdown"] == "Version 5"
    rows = session.exec(select(HelpPageRevision).where(HelpPageRevision.slug == "tree")).all()
    assert len(rows) == 1


def test_restore_a_revision(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    _put(anon_client, admin, "radar", "One", base_hash="h1")
    _put(anon_client, admin, "radar", "Two", base_hash="h2")
    oldest = anon_client.get("/api/help/pages/radar/revisions", headers=admin).json()[-1]

    restored = anon_client.post(
        f"/api/help/pages/radar/revisions/{oldest['id']}/restore", headers=admin
    )
    assert restored.status_code == 200
    assert restored.json()["markdown"] == "One"
    assert restored.json()["base_hash"] == "h1"
    revisions = anon_client.get("/api/help/pages/radar/revisions", headers=admin).json()
    assert [(r["action"], r["markdown"]) for r in revisions[:1]] == [("saved", "One")]


def test_restore_undoes_a_reset(anon_client: TestClient, make_user: MakeUser) -> None:
    admin = _admin(make_user)
    _put(anon_client, admin, "radar", "Mine")
    anon_client.delete("/api/help/pages/radar", headers=admin)
    reset = anon_client.get("/api/help/pages/radar/revisions", headers=admin).json()[0]
    assert reset["action"] == "reset"
    anon_client.post(f"/api/help/pages/radar/revisions/{reset['id']}/restore", headers=admin)
    assert anon_client.get("/api/help/pages/radar").json()["markdown"] == "Mine"


def test_restore_of_unknown_or_foreign_revision_is_404(client: TestClient) -> None:
    client.put("/api/help/pages/tree", json={"markdown": "Tree"})
    foreign = client.get("/api/help/pages/tree/revisions").json()[0]["id"]
    assert client.post(f"/api/help/pages/radar/revisions/{foreign}/restore").status_code == 404
    missing = "00000000-0000-0000-0000-00000000abcd"
    assert client.post(f"/api/help/pages/radar/revisions/{missing}/restore").status_code == 404


def test_auth_disabled_fills_the_name_without_a_user_row(
    anon_client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(config.AUTH_DISABLED_VAR, "1")
    saved = anon_client.put("/api/help/pages/manage-process", json={"markdown": "Ours"})
    assert saved.status_code == 200
    assert saved.json()["updated_by_name"] == "Local Admin"
    page = session.exec(select(HelpPage)).one()
    assert page.updated_by_id is None
    revision = session.exec(select(HelpPageRevision)).one()
    assert revision.saved_by_id is None
    assert revision.saved_by_name == "Local Admin"
    assert anon_client.delete("/api/help/pages/manage-process").status_code == 204


def test_name_snapshot_is_never_an_email(anon_client: TestClient, make_user: MakeUser) -> None:
    _, token = make_user(
        role=UserRole.Admin, username="ada@example.org", first_name="", last_name=""
    )
    headers = {"Authorization": f"Bearer {token}"}
    saved = _put(anon_client, headers, "radar", "Hello").json()
    assert "@" not in (saved["updated_by_name"] or "")


def test_deleting_the_editor_keeps_the_name(
    client: TestClient, session: Session, make_user: MakeUser
) -> None:
    user, token = make_user(role=UserRole.Admin, first_name="Gone", last_name="Admin")
    _put(client, {"Authorization": f"Bearer {token}"}, "radar", "Hello")
    for login in session.exec(select(AuthSession).where(AuthSession.user_id == user.id)).all():
        session.delete(login)
    session.delete(user)
    session.commit()
    session.expire_all()
    body = client.get("/api/help/pages/radar").json()
    assert body["updated_by_name"] == "Gone Admin"
