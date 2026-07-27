from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import create_app


def test_health_contract() -> None:
    client = TestClient(create_app())
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "service": "glove-upper-computer"}


def test_missing_web_build_has_diagnostic_root(tmp_path: Path) -> None:
    client = TestClient(create_app(web_dist=tmp_path / "missing"))
    response = client.get("/")
    assert response.status_code == 503
    assert response.json()["detail"] == "Web build is unavailable"
