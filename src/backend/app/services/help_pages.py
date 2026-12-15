"""Admin overrides of the bundled help pages: audience, validation, saves, resets and history.

The frontend bundles the default text of every help page and Guide chapter; an
override stored here wins until an admin resets the page. The backend never sees
the bundled text, so it validates only what is saved.

Who may read a page is decided by its slug: pages about projects (slugs that
start with ``projects``, ``funnel``, ``manage-process``, ``guide-funnel`` or
``guide-projects``) need funnel access, other ``manage`` pages an internal
account, and every other page is readable by anyone who may read the app.
"""

import enum
import re
import uuid
from dataclasses import dataclass, replace
from datetime import UTC, datetime

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.auth import is_internal_user
from app.models.help_page import HelpPage, HelpPageAction, HelpPageRevision
from app.models.user import User
from app.services.grants import actor_snapshot
from app.services.method_validation import unsupported_help_content
from app.services.projects import funnel_viewer
from app.time_utils import now_utc

SLUG_PATTERN = r"^[a-z0-9][a-z0-9-]{0,79}$"
MAX_MARKDOWN_CHARS = 60_000
MAX_BASE_HASH_CHARS = 80
REVISIONS_KEPT = 20
CONSTRUCT_PREVIEW_CHARS = 80

_SLUG = re.compile(SLUG_PATTERN)
_PROJECT_PREFIXES = ("projects", "funnel", "manage-process", "guide-funnel", "guide-projects")
_INTERNAL_PREFIXES = ("manage",)


class Audience(enum.StrEnum):
    """Who may read a help page."""

    Public = "public"
    Internal = "internal"
    Projects = "projects"


class HelpPageInputError(ValueError):
    """The submitted markdown cannot be saved.

    Attributes
    ----------
    code
        Stable machine code: ``help_empty``, ``help_too_long`` or
        ``help_unsupported_content``.
    constructs
        The offending constructs, for ``help_unsupported_content``.
    """

    def __init__(self, code: str, message: str, constructs: list[str] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.constructs = constructs or []


class HelpPageConflictError(ValueError):
    """The page changed since the client read it; ``page`` is the stored state."""

    def __init__(self, page: HelpPage | None) -> None:
        super().__init__("This help page was changed by someone else since you opened it.")
        self.page = page


class HelpPageNotFoundError(LookupError):
    """No revision with that id exists for the page."""


@dataclass(frozen=True, slots=True)
class PageView:
    """A help page as served: ``markdown`` is None when there is no readable override."""

    slug: str
    markdown: str | None
    base_hash: str | None
    updated_at: datetime | None
    updated_by_name: str | None


def is_valid_slug(slug: str) -> bool:
    """Whether ``slug`` is a well-formed page key."""
    return _SLUG.fullmatch(slug) is not None


def audience_of(slug: str) -> Audience:
    """Return who may read the page with this slug."""
    if slug.startswith(_PROJECT_PREFIXES):
        return Audience.Projects
    if slug.startswith(_INTERNAL_PREFIXES):
        return Audience.Internal
    return Audience.Public


def may_read(session: Session, user: User | None, slug: str) -> bool:
    """Whether ``user`` may read the override of the page with this slug."""
    audience = audience_of(slug)
    if audience is Audience.Projects:
        return funnel_viewer(session, user)
    if audience is Audience.Internal:
        return is_internal_user(user)
    return True


def as_utc(value: datetime) -> datetime:
    """Return ``value`` as an aware UTC datetime; naive values are taken as UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def find_page(session: Session, slug: str) -> HelpPage | None:
    """Return the override of ``slug``, or None."""
    return session.exec(select(HelpPage).where(HelpPage.slug == slug)).first()


def view_of(slug: str, page: HelpPage | None) -> PageView:
    """Build the served view of a page; an absent override gives empty fields."""
    if page is None:
        return PageView(slug, None, None, None, None)
    return PageView(
        slug=page.slug,
        markdown=page.markdown,
        base_hash=page.base_hash,
        updated_at=as_utc(page.updated_at),
        updated_by_name=page.updated_by_name,
    )


def read_page(session: Session, user: User | None, slug: str) -> PageView:
    """Return the override the caller may read, or an empty view.

    The name of the last editor is only given to internal accounts.
    """
    if not may_read(session, user, slug):
        return view_of(slug, None)
    view = view_of(slug, find_page(session, slug))
    if is_internal_user(user):
        return view
    return replace(view, updated_by_name=None)


def list_pages(session: Session) -> list[HelpPage]:
    """Return every override, by slug."""
    return list(session.exec(select(HelpPage).order_by(col(HelpPage.slug))).all())


def _shorten(construct: str) -> str:
    flat = " ".join(construct.split())
    if len(flat) <= CONSTRUCT_PREVIEW_CHARS:
        return flat
    return flat[: CONSTRUCT_PREVIEW_CHARS - 1] + "…"


def check_markdown(markdown: str) -> None:
    """Refuse empty, oversized or unsupported markdown.

    Raises
    ------
    HelpPageInputError
        With code ``help_empty``, ``help_too_long`` or ``help_unsupported_content``;
        the message names every offending construct.
    """
    if not markdown.strip():
        raise HelpPageInputError(
            "help_empty", "The help text is empty; reset the page to use the default."
        )
    if len(markdown) > MAX_MARKDOWN_CHARS:
        raise HelpPageInputError(
            "help_too_long",
            f"The help text has {len(markdown):,} characters; "
            f"at most {MAX_MARKDOWN_CHARS:,} are allowed.",
        )
    problems = unsupported_help_content(markdown)
    if not problems:
        return
    sentences = []
    for problem in problems:
        shown = _shorten(problem.construct)
        if problem.kind == "image":
            sentences.append(
                f"The image '{shown}' is not a built-in figure; only images written "
                "as ![Caption](figure:name) are allowed."
            )
        else:
            sentences.append(f"Raw HTML such as '{shown}' is not allowed; use markdown instead.")
    raise HelpPageInputError(
        "help_unsupported_content", " ".join(sentences), [p.construct for p in problems]
    )


def _append_revision(
    session: Session,
    slug: str,
    action: HelpPageAction,
    markdown: str,
    base_hash: str | None,
    at: datetime,
    actor: User | None,
) -> None:
    """Record a revision and keep only the newest :data:`REVISIONS_KEPT` of the slug."""
    last = session.exec(
        select(func.max(HelpPageRevision.number)).where(HelpPageRevision.slug == slug)
    ).one()
    actor_id, actor_name = actor_snapshot(actor)
    session.add(
        HelpPageRevision(
            slug=slug,
            number=(last or 0) + 1,
            action=action.value,
            markdown=markdown,
            base_hash=base_hash,
            saved_at=at,
            saved_by_id=actor_id,
            saved_by_name=actor_name,
        )
    )
    session.flush()
    for old in list_revisions(session, slug)[REVISIONS_KEPT:]:
        session.delete(old)


def save_page(
    session: Session,
    slug: str,
    markdown: str,
    actor: User | None,
    *,
    base_hash: str | None = None,
    keep_base_hash: bool = False,
    expected_updated_at: datetime | None = None,
) -> HelpPage:
    """Store ``markdown`` as the override of ``slug`` and record a ``saved`` revision.

    Parameters
    ----------
    keep_base_hash
        Keep the stored ``base_hash`` instead of replacing it with ``base_hash``.
    expected_updated_at
        When given, the save is refused unless the stored override was last
        updated at exactly this time (no override counts as a mismatch).

    Raises
    ------
    HelpPageInputError
        When the markdown is refused by :func:`check_markdown`.
    HelpPageConflictError
        When ``expected_updated_at`` does not match the stored state.
    """
    check_markdown(markdown)
    page = find_page(session, slug)
    if expected_updated_at is not None and (
        page is None or as_utc(page.updated_at) != as_utc(expected_updated_at)
    ):
        raise HelpPageConflictError(page)
    actor_id, actor_name = actor_snapshot(actor)
    now = now_utc()
    if page is None:
        page = HelpPage(slug=slug, markdown=markdown, created_at=now)
    else:
        page.markdown = markdown
    if not keep_base_hash:
        page.base_hash = base_hash
    page.updated_at = now
    page.updated_by_id = actor_id
    page.updated_by_name = actor_name
    session.add(page)
    _append_revision(session, slug, HelpPageAction.Saved, markdown, page.base_hash, now, actor)
    session.commit()
    session.refresh(page)
    return page


def reset_page(session: Session, slug: str, actor: User | None) -> bool:
    """Delete the override of ``slug`` and record a ``reset`` revision holding the removed text.

    Returns
    -------
    bool
        False when the page had no override, in which case nothing is recorded.
    """
    page = find_page(session, slug)
    if page is None:
        return False
    _append_revision(
        session, slug, HelpPageAction.Reset, page.markdown, page.base_hash, now_utc(), actor
    )
    session.delete(page)
    session.commit()
    return True


def list_revisions(session: Session, slug: str) -> list[HelpPageRevision]:
    """Return the revisions of ``slug``, newest first."""
    return list(
        session.exec(
            select(HelpPageRevision)
            .where(HelpPageRevision.slug == slug)
            .order_by(col(HelpPageRevision.number).desc(), col(HelpPageRevision.saved_at).desc())
        ).all()
    )


def restore_revision(
    session: Session, slug: str, revision_id: uuid.UUID, actor: User | None
) -> HelpPage:
    """Save the text of one revision of ``slug`` as its current override.

    Raises
    ------
    HelpPageNotFoundError
        When the revision does not exist or belongs to another page.
    HelpPageInputError
        When the revision's text is refused by :func:`check_markdown`.
    """
    revision = session.get(HelpPageRevision, revision_id)
    if revision is None or revision.slug != slug:
        raise HelpPageNotFoundError(f"Revision '{revision_id}' of help page '{slug}' not found")
    return save_page(session, slug, revision.markdown, actor, base_hash=revision.base_hash)
