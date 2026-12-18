import pytest
from httpx import AsyncClient

from app.api.v1 import health as health_module


async def test_health_live_ok(client: AsyncClient) -> None:
    res = await client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["data"]["status"] == "ok"
    assert "version" in body["data"]
    assert "env" in body["data"]
    assert res.headers.get("X-Request-ID")


async def test_health_ready_ok_with_docker_services(client: AsyncClient) -> None:
    res = await client.get("/api/v1/health/ready")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["data"]["status"] == "ready"
    assert body["data"]["components"] == {"postgres": "ok", "redis": "ok"}
    assert body["data"]["migrations"]["upToDate"] is True
    assert body["data"]["seed"]["loaded"] is True
    assert body["data"]["seed"]["products"] == 33


async def test_health_ready_returns_503_when_dependency_fails(
    client: AsyncClient, monkeypatch
) -> None:
    async def broken_redis() -> bool:
        raise ConnectionError("redis unreachable")

    monkeypatch.setattr(health_module, "check_redis", broken_redis)
    res = await client.get("/api/v1/health/ready")
    assert res.status_code == 503
    body = res.json()
    assert body["ok"] is False
    assert body["error"]["code"] == "SERVICE_UNAVAILABLE"
    assert body["error"]["requestId"]
    assert body["error"]["details"]["components"] == {
        "postgres": "ok",
        "redis": "error",
    }


async def test_health_live_reports_database_in_development(client: AsyncClient) -> None:
    res = await client.get("/api/v1/health")
    data = res.json()["data"]
    assert data["env"] == "development"
    assert isinstance(data["database"], str) and data["database"]


async def test_health_live_hides_database_outside_development(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = health_module.get_settings()
    monkeypatch.setattr(
        health_module, "get_settings", lambda: real.model_copy(update={"APP_ENV": "staging"})
    )
    data = (await client.get("/api/v1/health")).json()["data"]
    assert data["env"] == "staging"
    assert "database" not in data
