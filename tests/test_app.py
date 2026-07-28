import asyncio
from pathlib import Path
from typing import Callable

import pytest
from fastapi import WebSocket
from fastapi.testclient import TestClient

from backend import app as app_module
from backend.app import create_app
from backend.fanout import BinaryFanout
from backend.schemas import DeviceMapping, DevicesResponse, HandRuntimeState, PortIdentity


class FakeSerialManager:
    def __init__(self) -> None:
        self.mapping = DeviceMapping(
            left=PortIdentity(path="COM1", description="CH340"),
            right=PortIdentity(path="COM2", description="CH340"),
        )
        self.calibration_results: dict[str, dict[str, object]] = {
            "left": {"ok": True, "bytes": 12},
            "right": {"ok": False, "error": "serial port not connected"},
        }
        self.publish: Callable[[bytes], None] = lambda message: None
        self.start_count = 0
        self.stop_count = 0

    def start(self) -> None:
        self.start_count += 1

    def stop(self) -> None:
        self.stop_count += 1

    def devices(self) -> DevicesResponse:
        return DevicesResponse(
            ports=[
                PortIdentity(path="COM7", description="CH340"),
                PortIdentity(path="COM8", description="CH340"),
            ],
            mapping=self.mapping,
            hands={
                "left": HandRuntimeState(hand="left", state="online", active_path="COM7"),
                "right": HandRuntimeState(hand="right", state="disconnected"),
            },
        )

    def update_mapping(self, mapping: DeviceMapping) -> None:
        self.mapping = mapping

    def calibrate_zero(self) -> dict[str, dict[str, object]]:
        return self.calibration_results


@pytest.fixture
def fake_manager() -> FakeSerialManager:
    return FakeSerialManager()


@pytest.fixture(autouse=True)
def allow_starlette_test_client_host(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GLOVE_ALLOWED_HOSTS", "testserver")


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


def test_built_spa_and_assets_are_served(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text("<div id='root'></div>", encoding="utf-8")
    (dist / "real_man_hand.glb").write_bytes(b"glb")
    (assets / "app.js").write_text("export {}", encoding="utf-8")

    client = TestClient(create_app(web_dist=dist))

    assert client.get("/").status_code == 200
    assert client.get("/devices", headers={"Accept": "text/html"}).text == (
        "<div id='root'></div>"
    )
    assert client.get("/real_man_hand.glb").content == b"glb"
    assert client.get("/assets/app.js").status_code == 200


@pytest.mark.parametrize(
    "path",
    ["/real_man_hand.glb", "/missing.js", "/missing.css", "/missing.wasm"],
)
def test_missing_static_resource_is_not_handled_by_spa_fallback(
    tmp_path: Path,
    path: str,
) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<div id='root'></div>", encoding="utf-8")

    response = TestClient(create_app(web_dist=dist)).get(
        path,
        headers={"Accept": "text/html"},
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}


def test_extensionless_non_navigation_request_does_not_receive_spa(
    tmp_path: Path,
) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<div id='root'></div>", encoding="utf-8")

    response = TestClient(create_app(web_dist=dist)).get(
        "/devices",
        headers={"Accept": "application/json"},
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}


def test_unknown_api_route_is_not_handled_by_spa_fallback(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<div id='root'></div>", encoding="utf-8")

    client = TestClient(create_app(web_dist=dist))
    response = client.get("/api/not-found")

    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}
    assert client.get("/ws").status_code == 404
    assert client.get("/ws/gloves").status_code == 404


def test_default_config_path_uses_glove_data_dir(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GLOVE_DATA_DIR", str(tmp_path))

    assert app_module.default_config_path() == tmp_path / "config.json"


def test_spa_does_not_serve_files_outside_web_build(tmp_path: Path) -> None:
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    web_dist.joinpath("index.html").write_text("<main>safe</main>")
    secret = tmp_path / "secret.txt"
    secret.write_text("not for the web")

    client = TestClient(create_app(web_dist=web_dist))
    response = client.get("/%2e%2e/secret.txt")

    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}


def test_injected_manager_lifecycle_and_devices_contract(
    fake_manager: FakeSerialManager,
) -> None:
    assert fake_manager.start_count == 0

    with TestClient(create_app(serial_manager=fake_manager)) as client:
        assert fake_manager.start_count == 1
        response = client.get("/api/devices")
        assert response.status_code == 200
        assert response.json()["ports"][0] == {
            "path": "COM7",
            "vid": None,
            "pid": None,
            "serial_number": None,
            "location": None,
            "manufacturer": None,
            "product": None,
            "description": "CH340",
        }

    assert fake_manager.stop_count == 1


def test_start_failure_still_stops_injected_manager(
    fake_manager: FakeSerialManager,
) -> None:
    def fail_start() -> None:
        fake_manager.start_count += 1
        raise RuntimeError("start failed")

    fake_manager.start = fail_start  # type: ignore[method-assign]

    with pytest.raises(RuntimeError, match="start failed"):
        with TestClient(create_app(serial_manager=fake_manager)):
            pass

    assert fake_manager.start_count == 1
    assert fake_manager.stop_count == 1


def test_mapping_and_calibration_contract(fake_manager: FakeSerialManager) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        mapping = {
            "left": {"path": "COM7", "description": "CH340"},
            "right": {"path": "COM8", "description": "CH340"},
        }
        response = client.put(
            "/api/devices/mapping",
            json=mapping,
            headers={"origin": "http://testserver"},
        )
        assert response.status_code == 200
        assert fake_manager.mapping.left is not None
        assert fake_manager.mapping.left.path == "COM7"

        calibration = client.post(
            "/api/calibration/zero",
            headers={"origin": "http://testserver"},
        )
        assert calibration.status_code == 207
        assert calibration.json() == {
            "ok": False,
            "hands": {
                "left": {"ok": True, "bytes": 12},
                "right": {"ok": False, "error": "serial port not connected"},
            },
        }


@pytest.mark.parametrize(
    ("results", "expected_status", "expected_ok"),
    [
        ({"left": {"ok": True}}, 200, True),
        ({"left": {"ok": False, "error": "offline"}}, 409, False),
        ({}, 409, False),
    ],
)
def test_calibration_status_reflects_mapped_hand_results(
    fake_manager: FakeSerialManager,
    results: dict[str, dict[str, object]],
    expected_status: int,
    expected_ok: bool,
) -> None:
    fake_manager.calibration_results = results

    with TestClient(create_app(serial_manager=fake_manager)) as client:
        response = client.post(
            "/api/calibration/zero",
            headers={"origin": "http://testserver"},
        )

    assert response.status_code == expected_status
    assert response.json() == {"ok": expected_ok, "hands": results}


def test_websocket_forwards_exact_binary_payload(fake_manager: FakeSerialManager) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        with client.websocket_connect("/ws/gloves") as websocket:
            fake_manager.publish(b"\x01abc")
            assert websocket.receive_bytes() == b"\x01abc"


@pytest.mark.parametrize("path", ["/api/devices/mapping", "/api/calibration/zero"])
def test_mutating_api_rejects_cross_origin_browser_requests(
    fake_manager: FakeSerialManager,
    path: str,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        if path.endswith("mapping"):
            response = client.put(
                path,
                json={"left": None, "right": None},
                headers={"origin": "https://attacker.example"},
            )
        else:
            response = client.post(
                path,
                headers={"origin": "https://attacker.example"},
            )

    assert response.status_code == 403
    assert response.json() == {"detail": "Origin is not allowed"}


def test_mutating_api_allows_non_browser_client_without_origin(
    fake_manager: FakeSerialManager,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        response = client.put(
            "/api/devices/mapping",
            json={"left": None, "right": None},
        )

    assert response.status_code == 200


def test_explicit_allowed_origin_is_accepted(
    fake_manager: FakeSerialManager,
) -> None:
    app = create_app(
        serial_manager=fake_manager,
        allowed_origins={"https://gloves.example.test"},
    )
    with TestClient(app) as client:
        response = client.post(
            "/api/calibration/zero",
            headers={"origin": "https://gloves.example.test"},
        )

    assert response.status_code == 207


def test_allowed_origins_are_loaded_from_trimmed_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv(
        "GLOVE_ALLOWED_ORIGINS",
        " https://gloves.example.test/ ,http://192.0.2.8:18780 ",
    )

    assert app_module.configured_allowed_origins() == {
        "https://gloves.example.test",
        "http://192.0.2.8:18780",
    }


def test_control_header_allows_vite_proxy_without_enabling_simple_csrf(
    fake_manager: FakeSerialManager,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        response = client.put(
            "/api/devices/mapping",
            json={"left": None, "right": None},
            headers={
                "origin": "http://localhost:5173",
                "x-glove-control": "1",
            },
        )

    assert response.status_code == 200


def test_explicit_allowed_hosts_blocks_dns_rebinding_host(
    fake_manager: FakeSerialManager,
) -> None:
    app = create_app(serial_manager=fake_manager, allowed_hosts={"glove-host.local"})
    with TestClient(app, base_url="http://glove-host.local") as client:
        assert client.get("/api/health").status_code == 200
        blocked = client.get(
            "/api/health",
            headers={"host": "attacker-controlled.example"},
        )

    assert blocked.status_code == 400


@pytest.mark.parametrize(
    ("host", "origin"),
    [
        ("localhost:18780", "http://localhost:18780"),
        ("192.0.2.8:18780", "http://192.0.2.8:18780"),
        ("[2001:db8::8]:18780", "http://[2001:db8::8]:18780"),
    ],
)
def test_default_host_policy_accepts_loopback_names_and_ip_literals(
    fake_manager: FakeSerialManager,
    host: str,
    origin: str,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        response = client.put(
            "/api/devices/mapping",
            json={"left": None, "right": None},
            headers={"host": host, "origin": origin},
        )

    assert response.status_code == 200


def test_default_host_policy_rejects_matching_dns_rebinding_origin_even_with_control_header(
    fake_manager: FakeSerialManager,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        response = client.put(
            "/api/devices/mapping",
            json={"left": None, "right": None},
            headers={
                "host": "attacker.example",
                "origin": "http://attacker.example",
                "x-glove-control": "1",
            },
        )

    assert response.status_code == 400


def test_configured_allowed_hosts_adds_dns_names_without_disabling_ip_literals(
    fake_manager: FakeSerialManager,
) -> None:
    app = create_app(serial_manager=fake_manager, allowed_hosts={"glove-host.local"})
    with TestClient(app) as client:
        explicit = client.get("/api/health", headers={"host": "glove-host.local"})
        numeric = client.get("/api/health", headers={"host": "192.0.2.8:18780"})

    assert explicit.status_code == 200
    assert numeric.status_code == 200


def test_websocket_rejects_cross_origin_browser(fake_manager: FakeSerialManager) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        with pytest.raises(Exception):
            with client.websocket_connect(
                "/ws/gloves",
                headers={"origin": "https://attacker.example"},
            ):
                pass


def test_websocket_rejects_matching_origin_for_untrusted_dns_host(
    fake_manager: FakeSerialManager,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        with pytest.raises(Exception):
            with client.websocket_connect(
                "/ws/gloves",
                headers={
                    "host": "attacker.example",
                    "origin": "http://attacker.example",
                },
            ):
                pass


def test_websocket_accepts_vite_rewritten_target_origin(
    fake_manager: FakeSerialManager,
) -> None:
    with TestClient(create_app(serial_manager=fake_manager)) as client:
        with client.websocket_connect(
            "/ws/gloves",
            headers={"origin": "ws://testserver"},
        ):
            pass


async def test_idle_websocket_disconnect_removes_subscriber(
    fake_manager: FakeSerialManager,
) -> None:
    app = create_app(serial_manager=fake_manager)
    fanout = BinaryFanout(loop=asyncio.get_running_loop())
    app.state.fanout = fanout
    route = next(route for route in app.routes if route.path == "/ws/gloves")
    incoming: asyncio.Queue[dict[str, object]] = asyncio.Queue()
    accepted = asyncio.Event()

    async def receive() -> dict[str, object]:
        return await incoming.get()

    async def send(message: dict[str, object]) -> None:
        if message["type"] == "websocket.accept":
            accepted.set()

    await incoming.put({"type": "websocket.connect"})
    websocket = WebSocket(
        {
            "type": "websocket",
            "asgi": {"version": "3.0"},
            "scheme": "ws",
            "path": "/ws/gloves",
            "raw_path": b"/ws/gloves",
            "query_string": b"",
            "headers": [],
            "client": ("testclient", 50000),
            "server": ("testserver", 80),
            "subprotocols": [],
            "state": {},
        },
        receive=receive,
        send=send,
    )
    handler_task = asyncio.create_task(route.endpoint(websocket))  # type: ignore[attr-defined]
    try:
        await asyncio.wait_for(accepted.wait(), timeout=1)
        assert len(fanout.subscribers) == 1
        await incoming.put({"type": "websocket.disconnect", "code": 1000})
        await asyncio.wait_for(asyncio.shield(handler_task), timeout=0.1)
    finally:
        if not handler_task.done():
            handler_task.cancel()
        await asyncio.gather(handler_task, return_exceptions=True)

    assert not fanout.subscribers


async def test_websocket_send_failure_removes_subscriber(
    fake_manager: FakeSerialManager,
) -> None:
    app = create_app(serial_manager=fake_manager)
    fanout = BinaryFanout(loop=asyncio.get_running_loop())
    app.state.fanout = fanout
    route = next(route for route in app.routes if route.path == "/ws/gloves")
    incoming: asyncio.Queue[dict[str, object]] = asyncio.Queue()
    accepted = asyncio.Event()

    async def receive() -> dict[str, object]:
        return await incoming.get()

    async def send(message: dict[str, object]) -> None:
        if message["type"] == "websocket.accept":
            accepted.set()
        elif message["type"] == "websocket.send":
            raise RuntimeError("send failed")

    await incoming.put({"type": "websocket.connect"})
    websocket = WebSocket(
        {
            "type": "websocket",
            "asgi": {"version": "3.0"},
            "scheme": "ws",
            "path": "/ws/gloves",
            "raw_path": b"/ws/gloves",
            "query_string": b"",
            "headers": [],
            "client": ("testclient", 50000),
            "server": ("testserver", 80),
            "subprotocols": [],
            "state": {},
        },
        receive=receive,
        send=send,
    )
    handler_task = asyncio.create_task(route.endpoint(websocket))  # type: ignore[attr-defined]
    try:
        await asyncio.wait_for(accepted.wait(), timeout=1)
        fanout.publish_from_thread(b"payload")
        with pytest.raises(RuntimeError, match="send failed"):
            await asyncio.wait_for(asyncio.shield(handler_task), timeout=0.1)
    finally:
        if not handler_task.done():
            handler_task.cancel()
        await asyncio.gather(handler_task, return_exceptions=True)

    assert not fanout.subscribers
