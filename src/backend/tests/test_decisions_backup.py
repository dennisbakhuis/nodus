"""Backups carry proposals, decision sessions and per-authority reviews."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date

import pytest
from sqlalchemy import func
from sqlmodel import Session, SQLModel, select

from app.models.decision import CheckpointReview, DecisionSession, ProjectProposal
from app.models.project import CheckpointAttempt, Project
from app.models.user import User, UserRole
from app.services import project_decisions as decisions
from app.services import proposals
from app.services.backup_service import _TABLE_ORDER, export_backup, restore_backup
from app.services.project_checkpoints import DecisionInput
from app.services.projects import Definitions
from tests.decision_helpers import bind, publish_deck, team_with
from tests.test_methods_backup import _empty_engine

NEW_TABLES = (ProjectProposal, DecisionSession, CheckpointReview)


@pytest.fixture
def source() -> Iterator[Session]:
    engine = _empty_engine()
    with Session(engine) as session:
        yield session
    engine.dispose()


@pytest.fixture
def target() -> Iterator[Session]:
    engine = _empty_engine()
    with Session(engine) as session:
        yield session
    engine.dispose()


def _count(session: Session, model: type[SQLModel]) -> int:
    return session.exec(select(func.count()).select_from(model)).one()


def _user(session: Session, username: str, role: UserRole) -> User:
    user = User(
        username=username,
        first_name=username.title(),
        last_name="X",
        role=role.value,
        password_hash="x",
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _seed(session: Session) -> None:
    method = publish_deck(session)
    reader = _user(session, "rita", UserRole.Reader)
    writer = _user(session, "walt", UserRole.Writer)
    member = _user(session, "mona", UserRole.Reader)
    board = team_with(session, "Decision board", [member])
    bind(session, method, "board", board)
    draft = proposals.create(
        session,
        reader,
        proposals.ProposalInput(title="Idea", method_key="deck", intake_answers={"new": True}),
    )
    proposals.submit(session, draft, reader)
    proposals.accept(session, draft, writer, proposals.AcceptInput())
    session.add(ProjectProposal(method_id=method.id, title="Second idea", proposer_name="Rita X"))
    session.commit()
    project = session.get(Project, draft.project_id)
    assert project is not None
    defs = Definitions(session)
    decisions.submit(session, project, reader, defs, "board-gate", recommendation="Go")
    ds = decisions.create_session(
        session, member, defs, title="Board", held_on=date(2026, 12, 4), team_id=board.id
    )
    attempt = session.exec(select(CheckpointAttempt)).one()
    decisions.record(
        session,
        project,
        member,
        Definitions(session),
        "board-gate",
        DecisionInput(outcome_key="go", attempt_id=attempt.id, session_id=ds.id),
    )


def test_new_tables_are_backed_up_after_their_parents() -> None:
    names = [name for name, _ in _TABLE_ORDER]
    for model in NEW_TABLES:
        assert model.__tablename__ in names
    assert names.index("team") < names.index("decision_session")
    assert names.index("decision_session") < names.index("checkpoint_review")
    assert names.index("checkpoint_attempt") < names.index("checkpoint_review")
    assert names.index("project") < names.index("project_proposal")
    assert names.index("technology") < names.index("project_proposal")


@pytest.mark.parametrize("mode", ["fresh", "addon"])
def test_decisions_round_trip(source: Session, target: Session, mode: str) -> None:
    _seed(source)
    counts = {m.__tablename__: _count(source, m) for m in NEW_TABLES}
    assert all(counts.values())
    restore_backup(target, export_backup(source), mode=mode)
    assert {m.__tablename__: _count(target, m) for m in NEW_TABLES} == counts
    review = target.exec(select(CheckpointReview)).one()
    assert (review.status, review.decided_by_name) == ("passed", "Mona X")
    assert review.session_id == target.exec(select(DecisionSession)).one().id
    accepted = target.exec(
        select(ProjectProposal).where(ProjectProposal.status == "accepted")
    ).one()
    assert accepted.project_id is not None
