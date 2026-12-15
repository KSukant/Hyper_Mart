from fastapi import APIRouter
from httpx import ASGITransport, AsyncClient
from pydantic import BaseModel

from app.main import create_app


class _SamplePayload(BaseModel):
    qty: int


async def test_404_error_envelope_and_request_id(client: AsyncClient) -> None:
    res = await client.get(
        "/api/v1/does-not-exist",
        headers={"X-Request-ID": "req-test-404"},
    )
    assert res.status_code == 404
    assert res.headers.get("X-Request-ID") == "req-test-404"
    body = res.json()
    assert body["ok"] is False
    assert body["error"]["code"] == "NOT_FOUND"
    assert body["error"]["requestId"] == "req-test-404"


async def test_422_validation_error_shape() -> None:
    app = create_app()
    test_router = APIRouter()

    @test_router.post("/_test/validate")
    async def validate_ep(payload: _SamplePayload) -> dict[str, int]:
        return {"qty": payload.qty}

    app.include_router(test_router, prefix="/api/v1")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        await ac.get("/api/v1/auth/csrf")
        csrf_token = ac.cookies["hm_csrf"]
        res = await ac.post(
            "/api/v1/_test/validate",
            json={"qty": "not-an-int"},
            headers={"X-CSRF-Token": csrf_token},
        )

    assert res.status_code == 422
    body = res.json()
    assert body["ok"] is False
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["requestId"]
    assert isinstance(body["error"]["details"], list)


async def test_500_unhandled_exception_hides_internal_details() -> None:
    app = create_app()
    test_router = APIRouter()

    @test_router.get("/_test/boom")
    async def boom_ep() -> None:
        raise RuntimeError("secret-db-password-leak")

    app.include_router(test_router, prefix="/api/v1")

    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        res = await ac.get("/api/v1/_test/boom")

    assert res.status_code == 500
    body = res.json()
    assert body["ok"] is False
    assert body["error"]["code"] == "INTERNAL_ERROR"
    assert body["error"]["requestId"]
    assert "secret-db-password-leak" not in res.text
