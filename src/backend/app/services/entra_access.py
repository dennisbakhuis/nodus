"""Suspend the credentials of Entra users who lost access in Entra, and restore them.

A role from Entra is only read at sign-in, so an account that is deleted or
disabled in Entra keeps its Nodus sessions and API keys until someone deactivates
it in Nodus. With ``NODUS_ENTRA_ACCESS_SYNC=1`` this check runs on a schedule
(and through ``python -m app.cli entra-sync``): it asks Microsoft Graph, with the
app's own client credentials, whether each Entra-linked account still exists and
is enabled. When ``NODUS_AUTH_ENTRA_SERVICE_PRINCIPAL_ID`` is set, an account
without any app role assignment on that service principal counts as removed too.

Graph application permissions: ``User.Read.All`` for the account lookup, plus
``Directory.Read.All`` for the assignment check.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from enum import StrEnum

import httpx
from sqlmodel import Session, col, select

from app import auth_entra, config
from app.models.api_key import ApiKey, ApiKeySuspension
from app.models.user import User
from app.services.credentials import (
    end_sessions,
    lift_suspension,
    suspend_keys_created_for_others,
    suspend_owned_keys,
)

_log = logging.getLogger("app.entra_access")

GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0"
GRAPH_SCOPE = "https://graph.microsoft.com/.default"


class EntraAccess(StrEnum):
    """What Graph says about one account."""

    Present = "present"
    Removed = "removed"
    Unknown = "unknown"


@dataclass
class SyncResult:
    """Counts of one sync run, by outcome."""

    checked: int = 0
    suspended: list[str] = field(default_factory=list)
    restored: list[str] = field(default_factory=list)
    unknown: int = 0


def graph_app_token(settings: auth_entra.EntraSettings, client: httpx.Client) -> str:
    """Return an app-only Graph token from the client-credentials grant."""
    response = client.post(
        f"https://login.microsoftonline.com/{settings.tenant_id}/oauth2/v2.0/token",
        data={
            "client_id": settings.client_id,
            "client_secret": settings.client_secret,
            "grant_type": "client_credentials",
            "scope": GRAPH_SCOPE,
        },
    )
    response.raise_for_status()
    token = response.json().get("access_token")
    if not isinstance(token, str) or not token:
        raise RuntimeError("Token response has no access_token")
    return token


def check_account(
    oid: str, token: str, client: httpx.Client, service_principal_id: str = ""
) -> EntraAccess:
    """Ask Graph whether the account ``oid`` exists, is enabled and, optionally, assigned.

    A Graph error other than 404 gives ``Unknown``, so a Graph outage never
    suspends anyone.
    """
    headers = {"Authorization": f"Bearer {token}"}
    try:
        response = client.get(
            f"{GRAPH_BASE_URL}/users/{oid}", params={"$select": "accountEnabled"}, headers=headers
        )
        if response.status_code == 404:
            return EntraAccess.Removed
        response.raise_for_status()
        if response.json().get("accountEnabled") is False:
            return EntraAccess.Removed
        if not service_principal_id:
            return EntraAccess.Present
        assignments = client.get(
            f"{GRAPH_BASE_URL}/users/{oid}/appRoleAssignments",
            params={"$filter": f"resourceId eq {service_principal_id}"},
            headers=headers,
        )
        assignments.raise_for_status()
        if not assignments.json().get("value"):
            return EntraAccess.Removed
        return EntraAccess.Present
    except (httpx.HTTPError, ValueError) as exc:
        _log.warning("Entra access check failed for oid=%s: %s", oid, exc)
        return EntraAccess.Unknown


def _has_suspension(session: Session, user_id: object) -> bool:
    owned = select(ApiKey.id).where(
        ApiKey.user_id == user_id,
        col(ApiKey.suspended_reason).contains(ApiKeySuspension.EntraAccessLost.value),
    )
    minted = select(ApiKey.id).where(
        ApiKey.created_by_user_id == user_id,
        col(ApiKey.suspended_reason).contains(ApiKeySuspension.CreatorEntraAccessLost.value),
    )
    return session.exec(owned).first() is not None or session.exec(minted).first() is not None


def _suspend(session: Session, user: User) -> None:
    end_sessions(session, user.id)
    suspend_owned_keys(session, user.id, ApiKeySuspension.EntraAccessLost)
    suspend_keys_created_for_others(session, user.id, ApiKeySuspension.CreatorEntraAccessLost)


def restore_entra_access(session: Session, user: User) -> None:
    """Lift the Entra reasons of ``user``'s keys and of the keys they minted.

    The owner's and the creator's loss of access are separate reasons, so a key
    stays suspended while its owner, or its creator, still lacks access.
    """
    lift_suspension(session, ApiKeySuspension.EntraAccessLost, user_id=user.id)
    lift_suspension(session, ApiKeySuspension.CreatorEntraAccessLost, creator_id=user.id)


def sync_entra_access(session: Session, client: httpx.Client | None = None) -> SyncResult:
    """Check every active Entra-linked account against Graph and apply the result.

    Parameters
    ----------
    session : Session
        Database session; committed at the end.
    client : httpx.Client or None
        HTTP client, injected by tests; a client with a 10 s timeout otherwise.

    Returns
    -------
    SyncResult
        Ids of the accounts suspended and restored, and how many gave no answer.
    """
    settings = auth_entra.load_settings()
    service_principal_id = config.entra_service_principal_id()
    owns_client = client is None
    http = client or httpx.Client(timeout=10.0)
    result = SyncResult()
    try:
        token = graph_app_token(settings, http)
        users = session.exec(
            select(User).where(col(User.entra_oid).is_not(None)).where(User.is_active == True)  # noqa: E712
        ).all()
        for user in users:
            result.checked += 1
            access = check_account(str(user.entra_oid), token, http, service_principal_id)
            if access is EntraAccess.Unknown:
                result.unknown += 1
            elif access is EntraAccess.Removed:
                _suspend(session, user)
                result.suspended.append(str(user.id))
            elif _has_suspension(session, user.id):
                restore_entra_access(session, user)
                result.restored.append(str(user.id))
        session.commit()
    finally:
        if owns_client:
            http.close()
    _log.info(
        "Entra access sync: checked=%d suspended=%d restored=%d unknown=%d",
        result.checked,
        len(result.suspended),
        len(result.restored),
        result.unknown,
    )
    return result
