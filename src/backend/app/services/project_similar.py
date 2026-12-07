"""Similar items: earlier projects and submitted proposals that look like a new title.

The score blends word overlap and fuzzy matching of the normalised titles,
lifted by the overlap of title and summary together when a summary is given.
It lies between 0 and 1; only items at or above :data:`THRESHOLD` are kept.
"""

import re
from collections.abc import Iterable
from typing import Any

from rapidfuzz import fuzz
from sqlmodel import Session, col, select

from app.models.decision import ProjectProposal, ProposalStatus
from app.models.project import Project
from app.models.user import User
from app.services.normalize import normalize_alias
from app.services.projects import Definitions, phase_label
from app.services.proposals import can_see

LIMIT = 5
THRESHOLD = 0.4
MIN_TITLE = 4
_WORD_RE = re.compile(r"[a-z0-9]+")
_STOP_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "as",
        "at",
        "by",
        "for",
        "from",
        "in",
        "into",
        "is",
        "of",
        "on",
        "or",
        "the",
        "to",
        "with",
    }
)


def _stem(word: str) -> str:
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def tokens(text: str) -> frozenset[str]:
    """Return the meaningful words of ``text``, lower case and singular."""
    return frozenset(
        _stem(word)
        for word in _WORD_RE.findall(normalize_alias(text))
        if word not in _STOP_WORDS and len(word) > 1
    )


def _overlap(left: frozenset[str], right: frozenset[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def score(title: str, summary: str, other_title: str, other_summary: str) -> float:
    """Return how alike two items are, between 0 and 1."""
    own_words, other_words = tokens(title), tokens(other_title)
    fuzzy = fuzz.token_sort_ratio(" ".join(sorted(own_words)), " ".join(sorted(other_words)))
    title_score = 0.5 * _overlap(own_words, other_words) + 0.5 * fuzzy / 100
    if not summary.strip() or not other_summary.strip():
        return round(title_score, 3)
    text_score = _overlap(own_words | tokens(summary), other_words | tokens(other_summary))
    return round(max(title_score, 0.6 * title_score + 0.4 * text_score), 3)


def _candidates(
    session: Session, user: User, exclude: str | None
) -> Iterable[tuple[str, Any, str, str]]:
    excluded = (exclude or "").strip().upper()
    for project in session.exec(select(Project).where(col(Project.archived_at).is_(None))).all():
        if project.identifier != excluded:
            yield "project", project, project.title, project.summary
    for proposal in session.exec(
        select(ProjectProposal).where(ProjectProposal.status == ProposalStatus.Submitted.value)
    ).all():
        if can_see(proposal, user):
            yield "proposal", proposal, proposal.title, proposal.summary


def similar_items(
    session: Session,
    user: User,
    *,
    title: str,
    summary: str = "",
    exclude: str | None = None,
) -> list[dict[str, Any]]:
    """Return at most five projects and visible submitted proposals like ``title``, best first."""
    if len(normalize_alias(title).replace(" ", "")) < MIN_TITLE or not tokens(title):
        return []
    scored = []
    for kind, row, other_title, other_summary in _candidates(session, user, exclude):
        value = score(title, summary, other_title, other_summary)
        if value >= THRESHOLD:
            scored.append((value, kind, row))
    scored.sort(key=lambda entry: (-entry[0], entry[2].title.lower()))
    definitions = Definitions(session)
    items = []
    for value, kind, row in scored[:LIMIT]:
        if kind == "project":
            items.append(
                {
                    "kind": "project",
                    "identifier": row.identifier,
                    "proposal_id": None,
                    "title": row.title,
                    "status": row.status,
                    "phase_label": phase_label(definitions.of(row), row.phase_key),
                    "division": row.division,
                    "score": value,
                }
            )
        else:
            items.append(
                {
                    "kind": "proposal",
                    "identifier": None,
                    "proposal_id": row.id,
                    "title": row.title,
                    "status": row.status,
                    "phase_label": None,
                    "division": row.division,
                    "score": value,
                }
            )
    return items
