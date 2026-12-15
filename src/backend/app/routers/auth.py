"""Auth endpoints — login (with optional TOTP MFA), logout, /me, and MFA management."""

from datetime import UTC
from typing import Annotated

from fastapi import APIRouter, Cookie, Header, HTTPException, Request, Response, status
from sqlalchemy import or_
from sqlalchemy import update as sql_update
from sqlmodel import Session, col, select

from app import config
from app.auth import (
    MFA_CHALLENGE_TTL,
    SESSION_TTL,
    OptionalUserDep,
    SessionUserDep,
    auth_disabled,
    extract_bearer,
    generate_token,
    generate_totp_secret,
    hash_password,
    hash_token,
    is_internal_user,
    match_totp_step,
    totp_provisioning_uri,
    totp_qr_data_url,
    verify_password,
)
from app.db import SessionDep
from app.models.auth_session import AuthSession
from app.models.mfa_challenge import MfaChallenge
from app.models.person import Person
from app.models.user import User, UserRole
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    MfaCodeRequest,
    MfaDisableRequest,
    MfaLoginRequest,
    MfaSetupRequest,
    MfaSetupResponse,
)
from app.schemas.person import PersonReadManagement
from app.schemas.user import SelfProfileLink, SelfProfileUpdate, UserMe
from app.services.credentials import end_sessions
from app.services.login_throttle import (
    DEVICE_COOKIE_MAX_AGE_SECONDS,
    DEVICE_COOKIE_NAME,
    admit_login,
    admit_mfa,
    new_device_token,
    record_login_failure,
    record_login_success,
    record_mfa_failure,
    record_mfa_success,
)
from app.services.persons import (
    count_topic_links_for_person,
    ensure_person_for_user,
    find_unlinked_person_candidates,
    get_person_for_user,
    person_holds_project_role,
    update_person,
    user_profile_incomplete,
)
from app.time_utils import now_utc

router = APIRouter(prefix="/auth", tags=["auth"])


def _user_me(session: Session, user: User) -> UserMe:
    """Build a UserMe, flagging an incomplete linked profile (skipped when auth is off)."""
    me = UserMe.model_validate(user)
    if not auth_disabled():
        me.profile_incomplete = user_profile_incomplete(session, user.id)
    return me


@router.get("/config")
def auth_config() -> dict[str, object]:
    """Public configuration describing the active auth mode and providers.

    The frontend uses this to decide:
    - whether to show any login UI at all (``auth_enabled``);
    - which providers to offer (``providers`` — currently ``"local"``
      and/or ``"entra"``).

    When ``NODUS_AUTH_DISABLED=1`` is set, ``auth_enabled`` is ``false`` and
    ``providers`` is empty — every request is treated as the synthetic
    admin and there is no login flow.

    ``public_reader_disabled`` mirrors ``NODUS_PUBLIC_READER_DISABLED``. When
    True, the SPA should not offer an "browse anonymously" affordance — every
    backend endpoint will 401 for anonymous and public-reader callers.
    """
    if auth_disabled():
        return {"auth_enabled": False, "providers": [], "public_reader_disabled": False}
    providers: list[str] = ["local"]
    if config.auth_entra_enabled():
        providers.append("entra")
    return {
        "auth_enabled": True,
        "providers": providers,
        "public_reader_disabled": config.public_reader_disabled(),
    }


def _current_token_hash(authorization: str | None) -> str | None:
    """Hash of the bearer token of this request, so a change can keep the caller signed in."""
    token = extract_bearer(authorization)
    return hash_token(token) if token else None


def _issue_session(session: SessionDep, user: User) -> str:
    token = generate_token()
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=now_utc() + SESSION_TTL,
        )
    )
    session.commit()
    return token


# A real bcrypt hash of a random password, made with the same cost as real
# hashes: comparing against it takes the same time as a real comparison, so
# unknown, inactive and SSO-only accounts answer as slowly as a wrong password.
_DUMMY_PASSWORD_HASH = hash_password(generate_token())


def _client_address(request: Request) -> str | None:
    return request.client.host if request.client else None


def _invalid_login() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid username or password",
    )


def _set_device_cookie(response: Response, username: str) -> None:
    """Mark this browser as a known device of the account for the login throttle."""
    response.set_cookie(
        key=DEVICE_COOKIE_NAME,
        value=new_device_token(username),
        max_age=DEVICE_COOKIE_MAX_AGE_SECONDS,
        httponly=True,
        secure=True,
        samesite="strict",
        path="/api/auth",
    )


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    session: SessionDep,
    request: Request,
    response: Response,
    device: Annotated[str | None, Cookie(alias=DEVICE_COOKIE_NAME)] = None,
) -> LoginResponse:
    """Step 1 of login. Returns a session token directly when MFA is off,
    otherwise issues a short-lived `mfa_token` to be exchanged via /login/mfa.

    Repeated attempts are throttled (429), per username or, from a browser that
    signed in to the account before, per device; see
    :mod:`app.services.login_throttle`. Every failure costs one bcrypt check,
    whatever the reason, so the response time does not tell which accounts exist.
    """
    address = _client_address(request)
    user = session.exec(select(User).where(User.username == payload.username)).first()
    throttle_key = admit_login(payload.username, address, user.id if user else None, device)

    usable = user is not None and user.is_active and bool(user.password_hash)
    checked_hash = user.password_hash if user is not None and usable else _DUMMY_PASSWORD_HASH
    password_ok = verify_password(payload.password, checked_hash)
    if user is None or not usable or not password_ok:
        reason = "unknown_user" if user is None else ("unusable" if not usable else "password")
        record_login_failure(throttle_key, address, user.id if user else None, reason)
        raise _invalid_login()
    record_login_success(throttle_key)

    if config.public_reader_disabled() and user.role == UserRole.PublicReader.value:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Public-reader access is disabled on this deployment",
        )

    if not user.mfa_enabled:
        token = _issue_session(session, user)
        _set_device_cookie(response, user.username)
        return LoginResponse(token=token, user=_user_me(session, user))

    challenge_token = generate_token()
    session.add(
        MfaChallenge(
            challenge_hash=hash_token(challenge_token),
            user_id=user.id,
            expires_at=now_utc() + MFA_CHALLENGE_TTL,
        )
    )
    session.commit()
    return LoginResponse(requires_mfa=True, mfa_token=challenge_token)


@router.post("/login/mfa", response_model=LoginResponse)
def login_mfa(
    payload: MfaLoginRequest, session: SessionDep, request: Request, response: Response
) -> LoginResponse:
    """Step 2 of MFA login. Verify the TOTP code and exchange the challenge
    token for a real session token.

    A challenge allows a few wrong codes and is then dropped, so the next try
    needs the password again. A code that was accepted once is refused after that.
    """
    challenge_hash = hash_token(payload.mfa_token)
    challenge = session.exec(
        select(MfaChallenge).where(MfaChallenge.challenge_hash == challenge_hash)
    ).first()
    if challenge is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired MFA challenge",
        )
    expires_at = challenge.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= now_utc():
        session.delete(challenge)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="MFA challenge expired",
        )

    user = session.get(User, challenge.user_id)
    if user is None or not user.is_active or not user.mfa_enabled or not user.totp_secret:
        session.delete(challenge)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="MFA no longer available for this user",
        )

    if config.public_reader_disabled() and user.role == UserRole.PublicReader.value:
        session.delete(challenge)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Public-reader access is disabled on this deployment",
        )

    admit_mfa(user.id, _client_address(request))
    step = match_totp_step(user.totp_secret, payload.code, after_step=user.totp_last_step)
    if step is not None and not _claim_totp_step(session, user, step):
        step = None
    if step is None:
        if record_mfa_failure(challenge_hash, user.id, _client_address(request)):
            session.delete(challenge)
            session.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authenticator code",
        )

    record_mfa_success(user.id)
    session.delete(challenge)
    token = _issue_session(session, user)
    _set_device_cookie(response, user.username)
    return LoginResponse(token=token, user=_user_me(session, user))


def _claim_totp_step(session: SessionDep, user: User, step: int) -> bool:
    """Store ``step`` as the last accepted TOTP step, unless a parallel login already used it.

    A conditional update, so of two requests with the same code only one succeeds.
    """
    claimed = session.exec(
        sql_update(User)
        .where(col(User.id) == user.id)
        .where(or_(col(User.totp_last_step).is_(None), col(User.totp_last_step) < step))
        .values(totp_last_step=step)
    )
    session.commit()
    session.refresh(user)
    return claimed.rowcount == 1


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    """Revoke the bearer token. Idempotent: returns 204 even if the token is unknown."""
    if authorization:
        parts = authorization.split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token_hash = hash_token(parts[1].strip())
            row = session.exec(
                select(AuthSession).where(AuthSession.token_hash == token_hash)
            ).first()
            if row is not None:
                session.delete(row)
                session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=UserMe)
def me(user: OptionalUserDep, session: SessionDep) -> UserMe:
    """Return the authenticated user's profile, or 401 if anonymous."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return _user_me(session, user)


@router.get("/me/profile", response_model=PersonReadManagement)
def get_my_profile(user: SessionUserDep, session: SessionDep) -> PersonReadManagement:
    """Return the caller's own People profile, adopting/creating a linked one if missing."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if auth_disabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No profile when authentication is disabled",
        )
    person = ensure_person_for_user(session, user, adopt_match=True)
    return PersonReadManagement.model_validate(person)


@router.get("/me/profile/candidates", response_model=list[PersonReadManagement])
def get_my_profile_candidates(
    user: SessionUserDep, session: SessionDep
) -> list[PersonReadManagement]:
    """Account-less People matching the caller's name, so they can claim the right one.

    Only for internal accounts with a login session, the callers that may claim one.
    """
    if auth_disabled() or not is_internal_user(user):
        return []
    full_name = f"{user.first_name} {user.last_name}".strip()
    return [
        PersonReadManagement.model_validate(p)
        for p in find_unlinked_person_candidates(session, full_name)
    ]


@router.post("/me/profile/link", response_model=UserMe)
def link_my_profile(payload: SelfProfileLink, user: SessionUserDep, session: SessionDep) -> UserMe:
    """Link the caller's account to an existing account-less People record.

    Only an internal account may claim a record, only one whose name matches the
    account's own name (the candidates of ``/me/profile/candidates``), and never a
    record named in a project role or as business owner: linking that one is for
    an admin, because the link carries the right to decide checkpoints.

    Discards the caller's current linked Person when it's an empty auto-created stub
    (blank company, no topic links); otherwise just unlinks it to avoid data loss.
    """
    if auth_disabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No profile when authentication is disabled",
        )
    if not is_internal_user(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only internal accounts can claim a People record",
        )
    chosen = session.get(Person, payload.person_id)
    if chosen is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Person not found")
    if chosen.user_id is not None and chosen.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That person is already linked to another account",
        )
    if chosen.user_id is None:
        candidates = find_unlinked_person_candidates(
            session, f"{user.first_name} {user.last_name}".strip()
        )
        if chosen.id not in {p.id for p in candidates}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only claim a People record with your own name",
            )
        if person_holds_project_role(session, chosen.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This person holds a project role; ask an admin to link it",
            )

    current = get_person_for_user(session, user.id)
    if current is not None and current.id != chosen.id:
        is_stub = (
            not (current.company or "").strip()
            and count_topic_links_for_person(session, current.id) == 0
        )
        if is_stub:
            session.delete(current)
        else:
            current.user_id = None
            session.add(current)
        session.flush()

    chosen.user_id = user.id
    session.add(chosen)
    session.commit()
    session.refresh(user)
    return _user_me(session, user)


@router.patch("/me/profile", response_model=UserMe)
def update_my_profile(
    payload: SelfProfileUpdate, user: SessionUserDep, session: SessionDep
) -> UserMe:
    """Update the caller's own People profile (used by the first-login completion popup)."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if auth_disabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No profile when authentication is disabled",
        )
    person = ensure_person_for_user(session, user, adopt_match=True)
    update_person(
        session=session,
        person_id=person.id,
        full_name=payload.full_name,
        company=payload.company,
        email=payload.email,
        department=payload.department,
        role=payload.role,
    )
    session.refresh(user)
    return _user_me(session, user)


@router.post("/mfa/setup", response_model=MfaSetupResponse)
def mfa_setup(
    payload: MfaSetupRequest, user: SessionUserDep, session: SessionDep
) -> MfaSetupResponse:
    """Generate a fresh TOTP secret for the authenticated user.

    Needs the current password, so a stolen session cannot enroll an
    authenticator of its own. Accounts without a local password (Entra SSO)
    manage their second factor in Entra. The new secret is stored on the user
    row but `mfa_enabled` remains False until /auth/mfa/enable is called with a
    valid code. Calling this again overwrites any pending (un-confirmed) secret.
    """
    if not user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This account signs in through Entra; manage MFA there.",
        )
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid password")
    if user.mfa_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="MFA is already enabled. Disable it first to re-enroll.",
        )

    secret = generate_totp_secret()
    user.totp_secret = secret
    user.totp_last_step = None
    user.updated_at = now_utc()
    session.add(user)
    session.commit()

    uri = totp_provisioning_uri(secret, account_name=user.username)
    return MfaSetupResponse(
        secret=secret,
        provisioning_uri=uri,
        qr_data_url=totp_qr_data_url(uri),
    )


@router.post("/mfa/enable", response_model=UserMe)
def mfa_enable(payload: MfaCodeRequest, user: SessionUserDep, session: SessionDep) -> UserMe:
    """Confirm the pending TOTP secret and enable MFA for this user."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if user.mfa_enabled:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="MFA is already enabled")
    if not user.totp_secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending MFA secret — call /auth/mfa/setup first.",
        )
    step = match_totp_step(user.totp_secret, payload.code)
    if step is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authenticator code",
        )

    user.mfa_enabled = True
    user.totp_last_step = step
    user.updated_at = now_utc()
    session.add(user)
    session.commit()
    session.refresh(user)
    return _user_me(session, user)


@router.post("/change-password", response_model=UserMe)
def change_password(
    payload: ChangePasswordRequest,
    user: SessionUserDep,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> UserMe:
    """Self-service password change. Clears must_change_password and ends other sessions."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect"
        )
    if len(payload.new_password) < 4:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be at least 4 characters",
        )
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    user.updated_at = now_utc()
    session.add(user)
    end_sessions(session, user.id, keep_token_hash=_current_token_hash(authorization))
    session.commit()
    session.refresh(user)
    return _user_me(session, user)


@router.post("/mfa/disable", response_model=UserMe)
def mfa_disable(
    payload: MfaDisableRequest,
    user: SessionUserDep,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> UserMe:
    """Disable MFA after the user re-enters their password, and end the other sessions."""
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid password")

    user.mfa_enabled = False
    user.totp_secret = None
    user.totp_last_step = None
    user.updated_at = now_utc()
    session.add(user)
    end_sessions(session, user.id, keep_token_hash=_current_token_hash(authorization))
    session.commit()
    session.refresh(user)
    return _user_me(session, user)
