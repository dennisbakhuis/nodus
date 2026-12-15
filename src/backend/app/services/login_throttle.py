"""In-process throttle for password and MFA attempts, with log events.

Each attempt is counted when it is admitted, before the password or code is
checked, so parallel requests cannot slip past the limit; a success clears the
count. After a few free attempts, each further one pushes the earliest next
attempt back, doubling up to ``MAX_DELAY_SECONDS``, and an attempt before that
time gets 429 with ``Retry-After``.

Password attempts are counted per typed username, except from a browser that
signed in to that account before: a successful login sets a device cookie, and
attempts that carry it are counted for that device only. So an attacker who
hammers a username slows down unknown browsers, not the account's own user.
MFA codes are counted per account. There is no counter per client address:
behind a proxy every request has the proxy's address. State lives in this
process only, which fits a single-container deployment.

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
DEVICES_PER_ACCOUNT = 20
MAX_TRACKED_KEYS = 10_000
DEVICE_COOKIE_NAME = "nodus_device"
DEVICE_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60

_ADDRESS_SALT = secrets.token_bytes(16)


@dataclass
class _Counter:
    failures: int = 0
    next_allowed: float = 0.0
    last_failure: float = 0.0


class LoginThrottle:
    """Attempt counters by key, and the devices known per account."""

    def __init__(self, clock: object = time.monotonic) -> None:
        self._clock = clock
        self._counters: dict[str, _Counter] = {}
        self._devices: dict[str, dict[str, float]] = {}
        self._lock = threading.Lock()

    def _now(self) -> float:
        return float(self._clock())  # type: ignore[operator]

    def _counter(self, key: str, now: float) -> _Counter:
        counter = self._counters.get(key)
        if counter is None or now - counter.last_failure > FORGET_AFTER_SECONDS:
            if counter is None and len(self._counters) >= MAX_TRACKED_KEYS:
                self._make_room(now)
            counter = _Counter()
            self._counters[key] = counter
        return counter

    def _make_room(self, now: float) -> None:
        """Drop expired counters, then the oldest ones, so the table stays bounded."""
        for key in [
            k
            for k, c in self._counters.items()
            if now - c.last_failure > FORGET_AFTER_SECONDS and c.next_allowed <= now
        ]:
            del self._counters[key]
        if len(self._counters) >= MAX_TRACKED_KEYS:
            oldest = sorted(self._counters, key=lambda k: self._counters[k].last_failure)
            for key in oldest[: len(self._counters) - MAX_TRACKED_KEYS + 1]:
                del self._counters[key]

    def tracked(self) -> int:
        """Number of keys with a counter."""
        with self._lock:
            return len(self._counters)

    def admit(self, key: str, free_attempts: int) -> int:
        """Admit one attempt for ``key`` and count it, or return the seconds to wait.

        Returns
        -------
        int
            0 when the attempt is admitted (and counted), else the wait in seconds.
        """
        now = self._now()
        with self._lock:
            counter = self._counter(key, now)
            if counter.next_allowed > now:
                return math.ceil(counter.next_allowed - now)
            counter.failures += 1
            counter.last_failure = now
            over = counter.failures - free_attempts
            if over > 0:
                counter.next_allowed = now + min(2 ** (over - 1), MAX_DELAY_SECONDS)
            return 0

    def failures(self, key: str) -> int:
        """Current count of ``key``."""
        with self._lock:
            counter = self._counters.get(key)
            return counter.failures if counter is not None else 0

    def clear(self, key: str) -> None:
        """Forget ``key`` after a success."""
        with self._lock:
            self._counters.pop(key, None)

    def remember_device(self, account: str, device_hash: str) -> None:
        """Record a device that signed in to ``account``; the oldest drop out."""
        with self._lock:
            devices = self._devices.setdefault(account, {})
            devices[device_hash] = self._now()
            while len(devices) > DEVICES_PER_ACCOUNT:
                devices.pop(min(devices, key=lambda d: devices[d]))

    def knows_device(self, account: str, device_hash: str) -> bool:
        """Whether ``device_hash`` signed in to ``account`` before."""
        with self._lock:
            return device_hash in self._devices.get(account, {})

    def reset(self) -> None:
        """Forget everything; for tests."""
        with self._lock:
            self._counters.clear()
            self._devices.clear()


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


def _device_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _refuse(wait: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Too many failed attempts. Try again later.",
        headers={"Retry-After": str(wait)},
    )


def admit_login(
    username: str, address: str | None, user_id: object | None, device_token: str | None
) -> str:
    """Admit a password attempt or refuse it with 429; return the key it was counted on.

    A known device of the account is counted on its own key, every other attempt
    on the username.
    """
    account = account_key(username)
    key = account
    if device_token and throttle.knows_device(account, _device_hash(device_token)):
        key = "device:" + _device_hash(device_token)
    wait = throttle.admit(key, FREE_ACCOUNT_FAILURES)
    if wait > 0:
        _log.warning(
            "login.throttled user_id=%s address=%s retry_after=%d",
            user_id or "-",
            address_tag(address),
            wait,
        )
        raise _refuse(wait)
    return key


def record_login_failure(
    key: str, address: str | None, user_id: object | None, reason: str
) -> None:
    """Log a failed password login; it was counted when admitted."""
    _log.warning(
        "login.failed reason=%s user_id=%s address=%s failures=%d",
        reason,
        user_id or "-",
        address_tag(address),
        throttle.failures(key),
    )


def record_login_success(key: str) -> None:
    """Clear the count the attempt was made on."""
    throttle.clear(key)


def new_device_token(username: str) -> str:
    """Return a device token for a browser that just signed in to ``username``."""
    token = secrets.token_urlsafe(32)
    throttle.remember_device(account_key(username), _device_hash(token))
    return token


def admit_mfa(user_id: object, address: str | None) -> None:
    """Admit one MFA code for the account and count it, or refuse with 429."""
    wait = throttle.admit(mfa_key(user_id), FREE_MFA_FAILURES_PER_ACCOUNT)
    if wait > 0:
        _log.warning(
            "login.mfa_throttled user_id=%s address=%s retry_after=%d",
            user_id,
            address_tag(address),
            wait,
        )
        raise _refuse(wait)


def record_mfa_failure(challenge_hash: str, user_id: object, address: str | None) -> bool:
    """Count a wrong TOTP code for one challenge and log it.

    Returns
    -------
    bool
        True when the challenge has used up its attempts and must be dropped.
    """
    key = "mfa:" + challenge_hash
    throttle.admit(key, MFA_ATTEMPTS_PER_CHALLENGE)
    count = throttle.failures(key)
    _log.warning(
        "login.mfa_failed user_id=%s address=%s attempts=%d",
        user_id,
        address_tag(address),
        count,
    )
    if count >= MFA_ATTEMPTS_PER_CHALLENGE:
        throttle.clear(key)
        return True
    return False


def record_mfa_success(user_id: object) -> None:
    """Clear the account's MFA count after a correct code."""
    throttle.clear(mfa_key(user_id))
