"""Request body limits, upload ordering and image decoding limits."""

import asyncio
import io
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from starlette.formparsers import MultiPartParser
from starlette.types import Message, Receive, Scope, Send

from app import config
from app.body_limit import BodySizeLimitMiddleware
from app.main import application
from app.models.user import UserRole
from app.services import media
from app.services.media import decode_image, upload_media_asset

MB = 1024 * 1024
MEDIA = "/api/manage/media"


def _image_bytes(fmt: str, size: tuple[int, int] = (64, 64), mode: str = "RGB") -> bytes:
    buffer = io.BytesIO()
    Image.new(mode, size, 128 if mode == "L" else (10, 120, 200)).save(buffer, format=fmt)
    return buffer.getvalue()


async def _call(
    limit: int,
    chunks: list[bytes],
    headers: list[tuple[bytes, bytes]],
    path: str = "/api/anything",
) -> tuple[int, int]:
    """Drive the middleware with an app that reads the whole body; return (status, chunks read)."""
    scope: Scope = {"type": "http", "path": path, "headers": headers}
    pending = list(chunks)
    consumed = 0
    sent: list[Message] = []

    async def receive() -> Message:
        nonlocal consumed
        if not pending:
            return {"type": "http.disconnect"}
        consumed += 1
        return {"type": "http.request", "body": pending.pop(0), "more_body": bool(pending)}

    async def send(message: Message) -> None:
        sent.append(message)

    async def reading_app(scope: Scope, receive: Receive, send: Send) -> None:
        while True:
            message = await receive()
            if message["type"] == "http.disconnect" or not message.get("more_body"):
                break
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    wrapped = BodySizeLimitMiddleware(reading_app, limit=limit)
    await wrapped(scope, receive, send)
    return sent[0]["status"], consumed


class TestConfig:
    def test_default_is_just_above_the_media_limit(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.delenv(config.MAX_BODY_MB_VAR, raising=False)
        assert config.max_body_bytes() == 12 * MB
        assert config.max_body_bytes() > media.MAX_BYTES

    def test_env_overrides_and_bad_values_fall_back(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "3")
        assert config.max_body_bytes() == 3 * MB
        for bad in ("abc", "0", "-5", ""):
            monkeypatch.setenv(config.MAX_BODY_MB_VAR, bad)
            assert config.max_body_bytes() == 12 * MB

    def test_large_limit_is_never_below_the_default(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.delenv(config.MAX_LARGE_BODY_MB_VAR, raising=False)
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "1000")
        assert config.max_large_body_bytes() == 1000 * MB

    def test_flags_list_the_limits(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "7")
        assert dict(config.iter_active_flags())[config.MAX_BODY_MB_VAR] == "7"


class TestMiddleware:
    def test_declared_length_over_limit_is_refused_without_reading(self) -> None:
        status, consumed = asyncio.run(_call(1000, [b"x" * 10], [(b"content-length", b"5000")]))
        assert status == 413
        assert consumed == 0

    def test_streamed_body_is_cut_off_past_the_limit(self) -> None:
        chunks = [b"x" * 400 for _ in range(50)]
        status, consumed = asyncio.run(_call(1000, chunks, []))
        assert status == 413
        assert consumed == 3

    def test_body_within_limit_passes(self) -> None:
        status, _ = asyncio.run(
            _call(1000, [b"x" * 400, b"x" * 400], [(b"content-length", b"800")])
        )
        assert status == 200

    def test_unparsable_content_length_falls_back_to_streaming_count(self) -> None:
        status, _ = asyncio.run(_call(1000, [b"x" * 2000], [(b"content-length", b"not-a-number")]))
        assert status == 413


class TestApplication:
    def test_anonymous_oversized_upload_gets_413(self, anon_client: TestClient) -> None:
        resp = anon_client.post(
            MEDIA,
            files={"file": ("big.png", io.BytesIO(b"\x00" * (13 * MB)), "image/png")},
        )
        assert resp.status_code == 413
        assert "too large" in resp.json()["detail"]

    def test_limit_follows_the_environment(
        self, anon_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "1")
        resp = anon_client.post("/api/auth/login", content=b"x" * (2 * MB))
        assert resp.status_code == 413

    def test_backup_restore_gets_the_large_limit(
        self, anon_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "1")
        files = {"file": ("b.zip", io.BytesIO(b"\x00" * (2 * MB)), "application/zip")}
        for route in ("restore", "inspect"):
            resp = anon_client.post(f"/api/admin/backup/{route}", files=files)
            assert resp.status_code == 401

    def test_chunked_body_over_limit_gets_413(
        self, anon_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv(config.MAX_BODY_MB_VAR, "1")

        def chunks() -> Any:
            for _ in range(40):
                yield b"x" * (100 * 1024)

        resp = anon_client.post("/api/auth/login", content=chunks())
        assert resp.status_code == 413

    def test_media_route_is_still_documented_as_multipart(self) -> None:
        operation = application.openapi()["paths"]["/api/manage/media"]["post"]
        schema = operation["requestBody"]["content"]["multipart/form-data"]["schema"]
        assert "file" in schema["properties"]


class TestUploadOrder:
    @pytest.fixture
    def parsed(self, monkeypatch: pytest.MonkeyPatch) -> list[int]:
        calls: list[int] = []
        original = MultiPartParser.parse

        async def counting(self: MultiPartParser) -> Any:
            calls.append(1)
            return await original(self)

        monkeypatch.setattr(MultiPartParser, "parse", counting)
        return calls

    def test_anonymous_upload_is_refused_before_the_body_is_parsed(
        self, anon_client: TestClient, parsed: list[int]
    ) -> None:
        resp = anon_client.post(
            MEDIA, files={"file": ("a.png", io.BytesIO(_image_bytes("PNG")), "image/png")}
        )
        assert resp.status_code == 401
        assert parsed == []

    def test_reader_upload_is_refused_before_the_body_is_parsed(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[object, str]],
        auth_header: Callable[[str], dict[str, str]],
        parsed: list[int],
    ) -> None:
        _, token = make_user(role=UserRole.Reader)
        resp = anon_client.post(
            MEDIA,
            files={"file": ("a.png", io.BytesIO(_image_bytes("PNG")), "image/png")},
            headers=auth_header(token),
        )
        assert resp.status_code == 403
        assert parsed == []

    def test_writer_upload_is_parsed_and_stored(
        self,
        anon_client: TestClient,
        make_user: Callable[..., tuple[object, str]],
        auth_header: Callable[[str], dict[str, str]],
        parsed: list[int],
    ) -> None:
        _, token = make_user(role=UserRole.Writer)
        resp = anon_client.post(
            MEDIA,
            files={"file": ("a.png", io.BytesIO(_image_bytes("PNG")), "image/png")},
            headers=auth_header(token),
        )
        assert resp.status_code == 201
        assert parsed == [1]

    def test_missing_file_part_is_422(self, client: TestClient) -> None:
        resp = client.post(MEDIA, data={"other": "value"})
        assert resp.status_code == 422

    def test_json_body_is_422(self, client: TestClient) -> None:
        resp = client.post(MEDIA, json={"file": "x"})
        assert resp.status_code == 422

    def test_file_over_the_media_limit_is_422_when_read_bounded(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("app.routers.media.MAX_BYTES", 1000)
        resp = client.post(
            MEDIA, files={"file": ("a.png", io.BytesIO(b"\x00" * 5000), "image/png")}
        )
        assert resp.status_code == 422
        assert "maximum size" in resp.json()["detail"]


class TestImageDecoding:
    @pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP", "AVIF"])
    def test_allowed_formats_decode(self, fmt: str) -> None:
        image = decode_image(_image_bytes(fmt), f"image/{fmt.lower()}")
        assert image.mode == "RGB"

    @pytest.mark.parametrize("fmt", ["GIF", "BMP", "TIFF", "ICO", "PPM"])
    def test_other_formats_are_refused_whatever_the_declared_type(self, fmt: str) -> None:
        with pytest.raises(ValueError, match="could not be read"):
            decode_image(_image_bytes(fmt), "image/png")

    def test_upload_of_a_disguised_format_is_422(self, client: TestClient) -> None:
        resp = client.post(
            MEDIA, files={"file": ("a.png", io.BytesIO(_image_bytes("TIFF")), "image/png")}
        )
        assert resp.status_code == 422
        assert "could not be read" in resp.json()["detail"]

    def test_garbage_bytes_are_422_not_500(self, client: TestClient) -> None:
        resp = client.post(MEDIA, files={"file": ("a.png", io.BytesIO(b"nope"), "image/png")})
        assert resp.status_code == 422

    def test_image_over_the_pixel_limit_is_refused(self) -> None:
        tall = _image_bytes("PNG", size=(1, media.MAX_IMAGE_PIXELS + 1), mode="L")
        with pytest.raises(ValueError, match="maximum is 40,000,000 pixels"):
            decode_image(tall, "image/png")

    def test_pixel_limit_is_below_pillows_default(self) -> None:
        assert media.MAX_IMAGE_PIXELS < Image.MAX_IMAGE_PIXELS

    def test_oversized_image_upload_is_422(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(media, "MAX_IMAGE_PIXELS", 1000)
        resp = client.post(
            MEDIA,
            files={"file": ("a.png", io.BytesIO(_image_bytes("PNG", (64, 64))), "image/png")},
        )
        assert resp.status_code == 422
        assert "pixels" in resp.json()["detail"]

    @pytest.mark.parametrize("size", [(1, 30000), (30000, 1), (1, 1), (5000, 5000)])
    def test_hero_output_is_always_the_target_size(self, size: tuple[int, int]) -> None:
        image = Image.new("RGB", size, (1, 2, 3))
        assert media._fit_cover_crop(image, media.HERO_WIDTH, media.HERO_HEIGHT).size == (
            media.HERO_WIDTH,
            media.HERO_HEIGHT,
        )

    def test_extreme_aspect_ratio_upload_is_stored_at_hero_size(self, session: Any) -> None:
        asset = upload_media_asset(session, _image_bytes("PNG", (1, 30000), "L"), "image/png")
        assert (asset.width_px, asset.height_px) == (media.HERO_WIDTH, media.HERO_HEIGHT)
        stored = Image.open(io.BytesIO(asset.data))
        assert stored.size == (media.HERO_WIDTH, media.HERO_HEIGHT)
