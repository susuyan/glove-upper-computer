from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


def create_app(*, web_dist: Path | None = None) -> FastAPI:
    app = FastAPI(title="Glove Upper Computer", version="0.1.0")
    resolved_web_dist = web_dist or Path(__file__).resolve().parents[1] / "web" / "dist"

    @app.get("/api/health")
    def health() -> dict[str, object]:
        return {"ok": True, "service": "glove-upper-computer"}

    if resolved_web_dist.is_dir():
        resolved_web_dist = resolved_web_dist.resolve()
        assets = resolved_web_dist / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=assets), name="assets")

        @app.get("/{path:path}")
        def spa(path: str) -> FileResponse:
            requested = (resolved_web_dist / path).resolve()
            if (
                path
                and requested.is_relative_to(resolved_web_dist)
                and requested.is_file()
            ):
                return FileResponse(requested)
            return FileResponse(resolved_web_dist / "index.html")
    else:
        @app.get("/{path:path}")
        def missing_web(path: str) -> None:
            raise HTTPException(status_code=503, detail="Web build is unavailable")

    return app


app = create_app()
