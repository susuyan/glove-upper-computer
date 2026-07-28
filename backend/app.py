import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config_store import ConfigStore
from .fanout import BinaryFanout
from .schemas import DeviceMapping, DevicesResponse
from .serial_backend import PySerialBackend
from .serial_manager import SerialManager


def default_config_path() -> Path:
    data_dir = os.environ.get("GLOVE_DATA_DIR")
    root = (
        Path(data_dir).expanduser()
        if data_dir
        else Path.cwd() / ".glove-upper-computer"
    )
    return root / "config.json"


def configured_allowed_origins() -> set[str]:
    return {
        origin.strip().rstrip("/")
        for origin in os.environ.get("GLOVE_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    }


def configured_allowed_hosts() -> set[str]:
    return {
        host.strip()
        for host in os.environ.get("GLOVE_ALLOWED_HOSTS", "").split(",")
        if host.strip()
    }


def _request_origin(scheme: str, host: str) -> str:
    browser_scheme = "https" if scheme in {"https", "wss"} else "http"
    return f"{browser_scheme}://{host}".rstrip("/")


def _origin_allowed(origin: str | None, expected: str, extras: set[str]) -> bool:
    if origin is None:
        return True
    try:
        parsed = urlsplit(origin)
    except ValueError:
        return False
    if (
        parsed.scheme not in {"http", "https", "ws", "wss"}
        or not parsed.netloc
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or parsed.username is not None
        or parsed.password is not None
    ):
        return False
    browser_scheme = {"ws": "http", "wss": "https"}.get(parsed.scheme, parsed.scheme)
    normalized = f"{browser_scheme}://{parsed.netloc}".rstrip("/")
    return normalized == expected or normalized in extras


def create_app(
    *,
    web_dist: Path | None = None,
    config_path: Path | None = None,
    serial_manager: SerialManager | None = None,
    allowed_origins: set[str] | None = None,
    allowed_hosts: set[str] | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        loop = asyncio.get_running_loop()
        fanout = BinaryFanout(loop=loop)
        manager = serial_manager
        if manager is None:
            manager = SerialManager(
                backend=PySerialBackend(),
                config_store=ConfigStore(config_path or default_config_path()),
                publish=fanout.publish_from_thread,
            )
        else:
            manager.publish = fanout.publish_from_thread
        app.state.serial_manager = manager
        app.state.fanout = fanout
        try:
            manager.start()
            yield
        finally:
            manager.stop()

    app = FastAPI(title="Glove Upper Computer", version="0.1.0", lifespan=lifespan)
    host_allowlist = configured_allowed_hosts() if allowed_hosts is None else allowed_hosts
    if host_allowlist and "*" not in host_allowlist:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=sorted(host_allowlist))
    resolved_web_dist = web_dist or Path(__file__).resolve().parents[1] / "web" / "dist"
    origin_allowlist = configured_allowed_origins() if allowed_origins is None else allowed_origins

    def require_control_origin(request: Request) -> None:
        expected = _request_origin(request.url.scheme, request.headers.get("host", ""))
        has_control_header = request.headers.get("x-glove-control") == "1"
        if not has_control_header and not _origin_allowed(
            request.headers.get("origin"), expected, origin_allowlist
        ):
            raise HTTPException(status_code=403, detail="Origin is not allowed")

    @app.get("/api/health")
    def health() -> dict[str, object]:
        return {"ok": True, "service": "glove-upper-computer"}

    @app.get("/api/devices", response_model=DevicesResponse)
    def devices() -> DevicesResponse:
        return app.state.serial_manager.devices()

    @app.put("/api/devices/mapping", response_model=DevicesResponse)
    def update_mapping(mapping: DeviceMapping, request: Request) -> DevicesResponse:
        require_control_origin(request)
        app.state.serial_manager.update_mapping(mapping)
        return app.state.serial_manager.devices()

    @app.post("/api/calibration/zero")
    def calibrate_zero(request: Request) -> JSONResponse:
        require_control_origin(request)
        hands = app.state.serial_manager.calibrate_zero()
        succeeded = sum(result.get("ok") is True for result in hands.values())
        if hands and succeeded == len(hands):
            status_code = 200
        elif succeeded:
            status_code = 207
        else:
            status_code = 409
        return JSONResponse(
            status_code=status_code,
            content={"ok": status_code == 200, "hands": hands},
        )

    @app.websocket("/ws/gloves")
    async def gloves(websocket: WebSocket) -> None:
        expected = _request_origin(websocket.url.scheme, websocket.headers.get("host", ""))
        if not _origin_allowed(websocket.headers.get("origin"), expected, origin_allowlist):
            await websocket.close(code=1008, reason="Origin is not allowed")
            return
        async with app.state.fanout.subscribe() as queue:
            await websocket.accept()

            async def send_messages() -> None:
                while True:
                    await websocket.send_bytes(await queue.get())

            sender = asyncio.create_task(send_messages())
            handler = asyncio.current_task()
            if handler is None:
                raise RuntimeError("WebSocket handler is not running in a task")

            def wake_receiver(completed: asyncio.Task[None]) -> None:
                if not handler.done():
                    handler.cancel()

            sender.add_done_callback(wake_receiver)
            try:
                while True:
                    if (await websocket.receive())["type"] == "websocket.disconnect":
                        return
            except asyncio.CancelledError:
                if not sender.done() or sender.cancelled():
                    raise
                handler.uncancel()
                try:
                    sender.result()
                except WebSocketDisconnect:
                    return
            finally:
                sender.remove_done_callback(wake_receiver)
                sender.cancel()
                await asyncio.gather(sender, return_exceptions=True)

    if resolved_web_dist.is_dir():
        resolved_web_dist = resolved_web_dist.resolve()
        assets = resolved_web_dist / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=assets), name="assets")

        @app.get("/{path:path}")
        def spa(path: str, request: Request) -> FileResponse:
            if path in {"api", "ws"} or path.startswith(("api/", "ws/")):
                raise HTTPException(status_code=404, detail="Not Found")
            requested = (resolved_web_dist / path).resolve()
            if (
                path
                and requested.is_relative_to(resolved_web_dist)
                and requested.is_file()
            ):
                return FileResponse(requested)
            if path and (
                Path(path).suffix or "text/html" not in request.headers.get("accept", "")
            ):
                raise HTTPException(status_code=404, detail="Not Found")
            return FileResponse(resolved_web_dist / "index.html")
    else:
        @app.get("/{path:path}")
        def missing_web(path: str) -> None:
            raise HTTPException(status_code=503, detail="Web build is unavailable")

    return app


app = create_app()
