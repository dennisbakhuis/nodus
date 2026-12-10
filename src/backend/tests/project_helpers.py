"""Shared helpers for the project tests: a small method that exercises every rule."""

from __future__ import annotations

import json
from typing import Any

from sqlmodel import Session, select

from app.models.method import Method
from app.models.setting import Setting
from app.models.technology import Technology
from app.models.topic import Topic
from app.models.user import User
from app.services import methods as method_service
from app.services import projects as svc

LOOP_KEY = "loop"


def loop_definition(key: str = LOOP_KEY, prefix: str = "TST") -> dict[str, Any]:
    """Return a published-ready method with tracks, paths and every outcome effect."""
    return {
        "format": "nodus.method",
        "schema_version": 1,
        "meta": {"key": key, "name": "Loop", "description": "Test method"},
        "settings": {"identifier_prefix": prefix, "review_period_days": 30},
        "tracks": [{"key": "alpha", "label": "Alpha"}, {"key": "beta", "label": "Beta"}],
        "path_groups": [
            {
                "key": "way",
                "label": "Way",
                "paths": [{"key": "build", "label": "Build"}, {"key": "buy", "label": "Buy"}],
            }
        ],
        "roles": [{"key": "sponsor", "label": "Sponsor"}],
        "authorities": [{"key": "board", "label": "Board", "kind": "team"}],
        "fields": [
            {
                "key": "size",
                "label": "Size",
                "type": "select",
                "options": [{"key": "s", "label": "Small"}, {"key": "m", "label": "Medium"}],
            },
            {"key": "note", "label": "Note", "type": "text", "required_from_phase": "build"},
        ],
        "phases": [
            {
                "key": "start",
                "label": "Start",
                "raci": {"sponsor": "A"},
                "steps": [
                    {
                        "key": "s1",
                        "label": "First step",
                        "deliverables": [{"key": "d1", "label": "Plan", "kind": "link"}],
                    },
                    {"key": "s2", "label": "Beta step", "tracks": ["beta"]},
                ],
                "checkpoints": [
                    {
                        "key": "a-check",
                        "label": "Self-check",
                        "position": {"after_step": "s1"},
                        "rule": "team_records",
                        "outcomes": [
                            {"key": "ok", "label": "OK", "effect": "advance"},
                            {"key": "revise", "label": "Revise", "effect": "stay"},
                        ],
                    },
                    {
                        "key": "a-gate",
                        "label": "Start gate",
                        "rule": "team_records",
                        "outcomes": [
                            {
                                "key": "go",
                                "label": "Go",
                                "effect": "advance",
                                "allows_conditions": True,
                            },
                            {
                                "key": "go-build",
                                "label": "Go: build",
                                "effect": "advance",
                                "sets_path": "build",
                            },
                            {
                                "key": "go-buy",
                                "label": "Go: buy",
                                "effect": "advance",
                                "sets_path": "buy",
                            },
                            {
                                "key": "hold",
                                "label": "Hold",
                                "effect": "hold",
                                "requires_rationale": True,
                            },
                            {
                                "key": "stop",
                                "label": "Stop",
                                "effect": "stop",
                                "end_state": "stopped",
                                "requires_rationale": True,
                            },
                        ],
                    },
                ],
            },
            {
                "key": "build",
                "label": "Build",
                "steps": [
                    {"key": "b-build", "label": "Build it", "paths": ["build"]},
                    {"key": "b-buy", "label": "Buy it", "paths": ["buy"]},
                ],
                "checkpoints": [
                    {
                        "key": "b-gate-buy",
                        "label": "Buy gate",
                        "rule": "team_records",
                        "paths": ["buy"],
                        "outcomes": [
                            {"key": "go", "label": "Go", "effect": "advance"},
                            {
                                "key": "back",
                                "label": "Back",
                                "effect": "return",
                                "target_phase": "start",
                            },
                        ],
                    },
                    {
                        "key": "b-gate-build",
                        "label": "Board gate",
                        "rule": "authority_decides",
                        "authorities": ["board"],
                        "paths": ["build"],
                        "outcomes": [
                            {"key": "go", "label": "Go", "effect": "advance"},
                            {
                                "key": "stop",
                                "label": "Stop",
                                "effect": "stop",
                                "end_state": "stopped",
                            },
                        ],
                    },
                ],
            },
            {
                "key": "close",
                "label": "Close",
                "steps": [{"key": "c1", "label": "Hand over"}],
                "checkpoints": [
                    {
                        "key": "c-gate",
                        "label": "Closure",
                        "rule": "team_records",
                        "outcomes": [
                            {
                                "key": "done",
                                "label": "Done",
                                "effect": "complete",
                                "end_state": "completed",
                            },
                            {
                                "key": "stop",
                                "label": "Stop",
                                "effect": "stop",
                                "end_state": "stopped",
                            },
                        ],
                    }
                ],
            },
        ],
        "end_states": [
            {"key": "completed", "label": "Completed", "kind": "completed"},
            {"key": "stopped", "label": "Stopped", "kind": "stopped"},
        ],
    }


def publish_loop(session: Session, key: str = LOOP_KEY, prefix: str = "TST") -> Method:
    """Import and publish the loop method; returns the method."""
    method_service.import_definition(
        session, method_service.parse_document(loop_definition(key, prefix)), publish=True
    )
    method = method_service.get_method(session, key)
    assert method_service.published_of(session, method) is not None
    return method


def enable_funnel(session: Session, on: bool = True) -> None:
    """Switch the funnel on or off."""
    row = session.exec(select(Setting).where(Setting.key == "funnel.enabled")).first()
    if row is None:
        row = Setting(key="funnel.enabled", value="")
    row.value = "true" if on else "false"
    session.add(row)
    session.commit()


def set_capabilities(session: Session, mapping: dict[str, list[str]]) -> None:
    """Store the capability map."""
    row = session.exec(select(Setting).where(Setting.key == "access.capabilities")).first()
    if row is None:
        row = Setting(key="access.capabilities", value="")
    row.value = json.dumps(mapping)
    session.add(row)
    session.commit()


def technology(session: Session, name: str, *, public: bool = True) -> Technology:
    """Create a Backlog technology with its topic."""
    slug = name.lower().replace(" ", "-")
    topic = Topic(canonical_name=name, slug=slug, not_for_external_publication=not public)
    session.add(topic)
    session.commit()
    tech = Technology(topic_id=topic.id, registry_status="Backlog")
    session.add(tech)
    session.commit()
    session.refresh(tech)
    return tech


def new_project(session: Session, actor: User, title: str = "Sensor pilot", **kwargs: Any) -> Any:
    """Create a project on the loop method."""
    kwargs.setdefault("method_key", LOOP_KEY)
    return svc.create_project(session, actor, svc.ProjectInput(title=title, **kwargs))


def pass_check(session: Session, project: Any, actor: User) -> None:
    """Record the Start phase's required Self-check, so the Start gate may move the project on."""
    from app.services import project_checkpoints as cp

    cp.record_decision(
        session,
        project,
        actor,
        svc.Definitions(session),
        "a-check",
        cp.DecisionInput(outcome_key="ok"),
    )
