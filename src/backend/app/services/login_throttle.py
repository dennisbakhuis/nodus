"""In-process throttle for password and MFA attempts, with log events.

Counters are kept per typed username and, for MFA codes, per account. After a
few free failures, each further failure pushes the earliest next attempt back,
doubling up to ``MAX_DELAY_SECONDS``; an attempt before that time gets 429 with
``Retry-After``. There is no lockout: waiting always works, so an attacker
cannot lock a real user out for long. A password success clears the username
counter, an MFA success the account's MFA counter. There is no counter per
client address: behind a proxy every request has the proxy's address, so it
would throttle everyone at once. State lives in this process only, which fits a
single-container deployment; with several replicas each counts on its own.

Every failure and every refused attempt is logged on ``app.auth.throttle`` with
the account id (never the typed username) and a hash of the client address.
"""

from __future__ import annotations

import hashlib
import logging
import math
import secrets
import threading
import time
from dataclasses import dataclass

from fastapi import HTTPException, status

_log = logging.getLogger("app.auth.throttle")

FREE_ACCOUNT_FAILURES = 5
FREE_MFA_FAILURES_PER_ACCOUNT = 10
MAX_DELAY_SECONDS = 5 * 60
FORGET_AFTER_SECONDS = 60 * 60
MFA_ATTEMPTS_PER_CHALLENGE = 5

_ADDRESS_SALT = secrets.token_bytes(16)


@dataclass
class _Counter:
    failures: int = 0
    next_allowed: float = 0.0
    last_failure: float = 0.0


class LoginThrottle:
    """Failure counters keyed by account and by client address."""

    def __init__(self, clock: object = time.monotonic) -> None:
        self._clock = clock
        self._counters: dict[str, _Counter] = {}
        self._lock = threading.Lock()

    def _now(self) -> float:
        return float(self._clock())  # type: ignore[operator]

    def _counter(self, key: str, now: float) -> _Counter:
        counter = self._counters.get(key)
        if counter is None or now - counter.last_failure > FORGET_AFTER_SECONDS:
            counter = _Counter()
            self._counters[key] = counter
        return counter

    def retry_after(self, keys: list[str]) -> int:
        """Seconds until any of ``keys`` may try again; 0 when all may try now."""
        now = self._now()
        with self._lock:
            waits = [
                c.next_allowed - now
                for key in keys
                if (c := self._counters.get(key)) is not None and c.next_allowed > now
            ]
        return math.ceil(max(waits)) if waits else 0

    def fail(self, key: str, free_failures: int) -> int:
        """Record a failure for ``key`` and return the failure count."""
        now = self._now()
        with self._lock:
            counter = self._counter(key, now)
            counter.failures += 1
            counter.last_failure = now
            over = counter.failures - free_failures
            if over > 0:
                counter.next_allowed = now + min(2 ** (over - 1), MAX_DELAY_SECONDS)
            return counter.failures

    def failures(self, key: str) -> int:
        """Current failure count of ``key``."""
        with self._lock:
            counter = self._counters.get(key)
            return counter.failures if counter is not None else 0

    def clear(self, key: str) -> None:
        """Forget ``key`` after a success."""
        with self._lock:
            self._counters.pop(key, None)

    def reset(self) -> None:
        """Forget everything; for tests."""
        with self._lock:
            self._counters.clear()


throttle = LoginThrottle()


def address_tag(address: str | None) -> str:
    """Short salted hash of a client address, for logs without the raw address."""
    digest = hashlib.sha256(_ADDRESS_SALT + (address or "-").encode("utf-8")).hexdigest()
    return digest[:12]


def account_key(username: str) -> str:
    """Throttle key of a typed username, case-insensitive."""
    return "account:" + username.strip().lower()


def mfa_key(user_id: object) -> str:
    """Throttle key of the MFA codes of one account, across challenges."""
    return f"mfa-account:{user_id}"


def _refuse(wait: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Too many failed attempts. Try again later.",
        headers={"Retry-After": str(wait)},
    )


def check_login_allowed(username: str, address: str | None, user_id: object | None) -> None:
    """Refuse with 429 while the account must wait."""
    wait = throttle.retry_after([account_key(username)])
    if wait > 0:
        _log.warning(
            "login.throttled user_id=%s address=%s retry_after=%d",
            user_id or "-",
            address_tag(address),
            wait,
        )
        raise _refuse(wait)


def check_mfa_allowed(user_id: object, address: str | None) -> None:
    """Refuse with 429 while the account must wait after wrong MFA codes."""
    wait = throttle.retry_after([mfa_key(user_id)])
    if wait > 0:
        _log.warning(
            "login.mfa_throttled user_id=%s address=%s retry_after=%d",
            user_id,
            address_tag(address),
            wait,
        )
        raise _refuse(wait)


def record_login_failure(
    username: str, address: str | None, user_id: object | None, reason: str
) -> None:
    """Count a failed password login and log it."""
    count = throttle.fail(account_key(username), FREE_ACCOUNT_FAILURES)
    _log.warning(
        "login.failed reason=%s user_id=%s address=%s failures=%d",
        reason,
        user_id or "-",
        address_tag(address),
        count,
    )


def record_login_success(username: str) -> None:
    """Clear the account counter after a successful login."""
    throttle.clear(account_key(username))


def record_mfa_failure(challenge_hash: str, user_id: object, address: str | None) -> bool:
    """Count a wrong TOTP code for one challenge and for the account, and log it.

    Returns
    -------
    bool
        True when the challenge has used up its attempts and must be dropped.
    """
    count = throttle.fail("mfa:" + challenge_hash, MFA_ATTEMPTS_PER_CHALLENGE)
    throttle.fail(mfa_key(user_id), FREE_MFA_FAILURES_PER_ACCOUNT)
    _log.warning(
        "login.mfa_failed user_id=%s address=%s attempts=%d",
        user_id,
        address_tag(address),
        count,
    )
    if count >= MFA_ATTEMPTS_PER_CHALLENGE:
        throttle.clear("mfa:" + challenge_hash)
        return True
    return False


def record_mfa_success(user_id: object) -> None:
    """Clear the account's MFA counter after a correct code."""
    throttle.clear(mfa_key(user_id))
