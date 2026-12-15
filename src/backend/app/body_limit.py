"""ASGI middleware that caps the size of request bodies before any route reads them."""

from __future__ import annotations

import json

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app import config

LARGE_BODY_PATH_SUFFIXES: tuple[str, ...] = (
    "/admin/backup/inspect",
    "/admin/backup/restore",
    "/manage/import/technologies",
)


class BodySizeLimitMiddleware:
    """Refuse request bodies over a limit with 413.

    A declared ``Content-Length`` over the limit is refused without reading the
    body. A body without a usable length, such as a chunked one, is cut off once
    it passes the limit and answered with 413 as well. The backup restore and
    technology import routes get the larger limit from
    ``config.max_large_body_bytes``; every other route gets ``config.max_body_bytes``.

    Parameters
    ----------
    app : ASGIApp
        The wrapped application.
    limit : int | None
        Fixed default limit in bytes. When None, ``config.max_body_bytes()`` is read per request.
    large_limit : int | None
        Fixed limit in bytes for the large routes. When None,
        ``config.max_large_body_bytes()`` is read per request.
    """

    def __init__(
        self, app: ASGIApp, limit: int | None = None, large_limit: int | None = None
    ) -> None:
        self.app = app
        self._limit = limit
        self._large_limit = large_limit

    def _limit_for(self, path: str) -> int:
        default = self._limit if self._limit is not None else config.max_body_bytes()
        if path.rstrip("/").endswith(LARGE_BODY_PATH_SUFFIXES):
            large = (
                self._large_limit
                if self._large_limit is not None
                else config.max_large_body_bytes()
            )
            return max(default, large)
        return default

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = self._limit_for(scope["path"])
        declared = _declared_length(scope)
        if declared is not None and declared > limit:
            await _send_too_large(send, limit)
            return

        received = 0
        exceeded = False
        responded = False

        async def limited_receive() -> Message:
            nonlocal received, exceeded
            if exceeded:
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    exceeded = True
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message: Message) -> None:
            nonlocal responded
            if responded:
                return
            if exceeded:
                responded = True
                await _send_too_large(send, limit)
                return
            await send(message)

        await self.app(scope, limited_receive, guarded_send)
        if exceeded and not responded:
            await _send_too_large(send, limit)


def _declared_length(scope: Scope) -> int | None:
    for name, value in scope["headers"]:
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


async def _send_too_large(send: Send, limit: int) -> None:
    body = json.dumps(
        {"detail": f"Request body too large; the limit is {limit // (1024 * 1024)} MB"}
    ).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
                (b"connection", b"close"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
