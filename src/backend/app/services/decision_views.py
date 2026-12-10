"""Read models of decision sessions and the "copy as e-mail" text of a submission."""

import uuid
from typing import Any

from sqlmodel import Session, col, select

from app.models.decision import DecisionSession
from app.models.project import AttemptStatus, CheckpointAttempt, Project
from app.models.user import User
from app.services.project_assessments import sweep
from app.services.project_decisions import is_session_manager, session_items
from app.services.project_views import attempt_view, attempt_views, list_items, pair_adjacent
from app.services.projects import Definitions, aware, aware_or_none


def session_dict(
    session: Session,
    ds: DecisionSession,
    user: User | None,
    attempts: list[CheckpointAttempt] | None = None,
) -> dict[str, Any]:
    """Return a session's summary as the API shows it."""
    ids = session_items(ds)
    if attempts is None:
        attempts = (
            list(
                session.exec(
                    select(CheckpointAttempt).where(col(CheckpointAttempt.id).in_(ids))
                ).all()
            )
            if ids
            else []
        )
    return {
        "id": ds.id,
        "title": ds.title,
        "held_on": ds.held_on,
        "team": {"id": ds.team_id, "name": ds.team_name or ""},
        "notes": ds.notes,
        "created_by_name": ds.created_by_name,
        "created_at": aware(ds.created_at),
        "closed_at": aware_or_none(ds.closed_at),
        "item_count": len(ids),
        "decided_count": sum(1 for a in attempts if a.status == AttemptStatus.Decided.value),
        "can_manage": ds.closed_at is None and is_session_manager(session, ds, user),
    }


def list_sessions(
    session: Session, user: User | None, *, team_id: uuid.UUID | None = None, open_only: bool | None
) -> list[dict[str, Any]]:
    """Return sessions, newest meeting first, optionally of one team or only open/closed ones."""
    stmt = select(DecisionSession)
    if team_id is not None:
        stmt = stmt.where(DecisionSession.team_id == team_id)
    if open_only is True:
        stmt = stmt.where(col(DecisionSession.closed_at).is_(None))
    elif open_only is False:
        stmt = stmt.where(col(DecisionSession.closed_at).is_not(None))
    rows = session.exec(stmt).all()
    rows = sorted(rows, key=lambda r: (r.held_on, aware(r.created_at)), reverse=True)
    return [session_dict(session, row, user) for row in rows]


def session_detail(session: Session, ds: DecisionSession, user: User | None) -> dict[str, Any]:
    """Return a session with its items in order, paired projects adjacent."""
    sweep(session)
    session.refresh(ds)
    ids = session_items(ds)
    rows = (
        session.exec(
            select(CheckpointAttempt, Project)
            .join(Project, col(Project.id) == col(CheckpointAttempt.project_id))
            .where(col(CheckpointAttempt.id).in_(ids))
        ).all()
        if ids
        else []
    )
    by_id = {a.id: (a, p) for a, p in rows}
    ordered = [by_id[i] for i in ids if i in by_id]
    definitions = Definitions(session)
    projects = list({p.id: p for _, p in ordered}.values())
    items = {row["id"]: row for row in list_items(session, projects, user, definitions)}
    views = pair_adjacent(
        [
            attempt_view(session, a, user, definitions, project=p, item=items[p.id])
            for a, p in ordered
        ]
    )
    result = session_dict(session, ds, user, [a for a, _ in ordered])
    result["items"] = [{"position": i + 1, "attempt": v} for i, v in enumerate(views)]
    return result


def email_text(session: Session, attempt: CheckpointAttempt, user: User | None) -> dict[str, Any]:
    """Return a plain-text subject and body for a submission, without any address.

    ``decide_path`` is the decision page of the submission's checkpoint;
    the body names it and lists what was missing at submission.
    """
    project = session.get(Project, attempt.project_id)
    if project is None:
        raise LookupError("Project not found")
    view = attempt_views(session, [(attempt, project)], user, Definitions(session))[0]
    link_path = f"/funnel/{project.identifier}"
    authorities = ", ".join(a["label"] for a in view["authorities"]) or "the decision makers"
    lines = [
        f"{project.identifier} {project.title}",
        "",
        f"Checkpoint: {attempt.checkpoint_label}",
        f"Asked: {authorities} to decide on {attempt.checkpoint_label}.",
    ]
    if attempt.target_date is not None:
        lines.append(f"Decision wanted by: {attempt.target_date.isoformat()}")
    if attempt.submitted_by_name:
        submitted = aware_or_none(attempt.submitted_at)
        when = f" on {submitted.date().isoformat()}" if submitted else ""
        lines.append(f"Submitted by: {attempt.submitted_by_name}{when}")
    lines += ["", "Recommendation:", attempt.recommendation or "(none)"]
    if view["evidence"]:
        lines += ["", "Evidence:"]
        lines += [f"- {link['label']}: {link['url']}" for link in view["evidence"]]
    if missing := (view.get("missing_at_submission") or []):
        lines += ["", "Not yet provided when submitted:"]
        lines += [f"- {item['label']}" for item in missing]
    decide_path = f"/projects/{project.identifier}/decide/{attempt.checkpoint_key}"
    lines += [
        "",
        f"Open the project in Nodus: {link_path}",
        f"Record the decision in Nodus: {decide_path}",
    ]
    return {
        "subject": f"{project.identifier} {project.title}: {attempt.checkpoint_label} for decision",
        "body": "\n".join(lines),
        "link_path": link_path,
        "decide_path": decide_path,
    }
