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


def test_spa_does_not_serve_files_outside_web_build(tmp_path: Path) -> None:
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    web_dist.joinpath("index.html").write_text("<main>safe</main>")
    secret = tmp_path / "secret.txt"
    secret.write_text("not for the web")

    client = TestClient(create_app(web_dist=web_dist))
    response = client.get("/%2e%2e/secret.txt")

    assert response.status_code == 200
    assert response.text == "<main>safe</main>"
    assert "not for the web" not in response.text
