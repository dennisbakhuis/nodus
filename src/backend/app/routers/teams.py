"""Teams: named sets of user accounts.

Every internal reader may list teams and search the member picker; only admins
create, rename, delete teams and set their members. Member data is a name and a
department only: no e-mail addresses, usernames or roles.
"""

import uuid

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

from app.auth import AdminDep, ReaderDep
from app.db import SessionDep
from app.models.team import Team
from app.services import teams as team_service
from app.services.grants import teams_of
from app.services.teams import (
    MemberDisplay,
    TeamConflictError,
    TeamMemberNotFoundError,
    TeamValidationError,
)

router = APIRouter(prefix="/teams", tags=["teams"])


class TeamMemberRead(BaseModel):
    """A team member as shown to readers: id, name and department."""

    user_id: uuid.UUID
    display_name: str
    department: str | None = None


class TeamRead(BaseModel):
    """A team with its members."""

    id: uuid.UUID
    key: str
    name: str
    description: str | None = None
    members: list[TeamMemberRead]


class TeamCreate(BaseModel):
    """POST body for a new team."""

    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


class TeamUpdate(BaseModel):
    """PATCH body; omitted fields stay as they are, ``description: null`` clears it."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


class TeamMembersUpdate(BaseModel):
    """PUT body: the complete new member list."""

    user_ids: list[uuid.UUID]


def _member_read(member: MemberDisplay) -> TeamMemberRead:
    return TeamMemberRead(
        user_id=member.user_id,
        display_name=member.display_name,
        department=member.department,
    )


def _team_read(session: SessionDep, team: Team) -> TeamRead:
    return TeamRead(
        id=team.id,
        key=team.key,
        name=team.name,
        description=team.description,
        members=[_member_read(m) for m in team_service.team_members(session, team)],
    )


def _get_or_404(session: SessionDep, team_id: uuid.UUID) -> Team:
    team = team_service.get_team(session, team_id)
    if team is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Team not found")
    return team


@router.get("", response_model=list[TeamRead])
def list_teams(
    session: SessionDep,
    _user: ReaderDep,
    member: uuid.UUID | None = None,
    q: str = Query(default="", max_length=100),
) -> list[TeamRead]:
    """Return teams with their members, ordered by name.

    ``member`` keeps the teams of one account; ``q`` matches the team name or a
    member's name.
    """
    teams = team_service.list_teams(session, member=member, query=q)
    return [_team_read(session, t) for t in teams]


@router.get("/mine", response_model=list[TeamRead])
def my_teams(session: SessionDep, user: ReaderDep) -> list[TeamRead]:
    """Return the caller's teams with their members."""
    return [_team_read(session, t) for t in teams_of(session, user)]


@router.get("/member-options", response_model=list[TeamMemberRead])
def member_options(
    session: SessionDep,
    _user: ReaderDep,
    q: str = Query(default="", max_length=100),
) -> list[TeamMemberRead]:
    """Return up to 20 active internal accounts whose name matches ``q``."""
    return [_member_read(m) for m in team_service.member_options(session, q)]


@router.post("", response_model=TeamRead, status_code=status.HTTP_201_CREATED)
def create_team(payload: TeamCreate, session: SessionDep, _admin: AdminDep) -> TeamRead:
    """Create a team; 409 when the name or the key derived from it is taken."""
    try:
        team = team_service.create_team(session, payload.name, payload.description)
    except TeamConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except TeamValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _team_read(session, team)


@router.patch("/{team_id}", response_model=TeamRead)
def update_team(
    team_id: uuid.UUID, payload: TeamUpdate, session: SessionDep, _admin: AdminDep
) -> TeamRead:
    """Rename a team or change its description; the key never changes."""
    team = _get_or_404(session, team_id)
    try:
        team = team_service.update_team(
            session,
            team,
            name=payload.name,
            description=payload.description,
            set_description="description" in payload.model_fields_set,
        )
    except TeamConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except TeamValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _team_read(session, team)


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_team(team_id: uuid.UUID, session: SessionDep, _admin: AdminDep) -> Response:
    """Delete a team and its memberships; 409 when a registered check reports it in use."""
    team = _get_or_404(session, team_id)
    try:
        team_service.delete_team(session, team)
    except TeamConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/{team_id}/members", response_model=TeamRead)
def set_members(
    team_id: uuid.UUID, payload: TeamMembersUpdate, session: SessionDep, _admin: AdminDep
) -> TeamRead:
    """Replace the member list; 404 for an unknown user id, 422 for a non-internal account."""
    team = _get_or_404(session, team_id)
    try:
        team = team_service.set_team_members(session, team, payload.user_ids)
    except TeamMemberNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except TeamValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _team_read(session, team)
