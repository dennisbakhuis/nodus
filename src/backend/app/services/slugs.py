"""Slug derivation for Topics, shared by the registry and the importers."""

import re
import uuid

from sqlmodel import Session, select

from app.models.topic import Topic

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def slugify(name: str) -> str:
    """Return the URL slug for a display name: lowercase, hyphen-separated."""
    return _SLUG_RE.sub("-", name.lower()).strip("-")


def ensure_unique_topic_slug(
    session: Session, base: str, exclude_id: uuid.UUID | None = None
) -> str:
    """Return ``base``, or ``base-N`` for the first N that no other Topic uses.

    Parameters
    ----------
    session : Session
        Active database session.
    base : str
        Preferred slug.
    exclude_id : uuid.UUID | None
        Topic whose own slug does not count as taken (for renames).

    Returns
    -------
    str
        A slug no other Topic holds.
    """
    candidate = base
    counter = 1
    while True:
        stmt = select(Topic).where(Topic.slug == candidate)
        if exclude_id is not None:
            stmt = stmt.where(Topic.id != exclude_id)
        if session.exec(stmt).first() is None:
            return candidate
        candidate = f"{base}-{counter}"
        counter += 1
