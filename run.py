import logging
from logging.handlers import RotatingFileHandler
import socket
import sys
import threading
import webbrowser

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.config import HOST, ICON_PATH, LOG_FILE, PORT, STATIC_DIR
from app.routers import api
from app.tray import TrayIcon, show_message

AUTHORITY = f"localhost:{PORT}"
ORIGIN = f"http://{AUTHORITY}"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(api.router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def local_requests(request: Request, call_next):
    if request.client is None or request.client.host != HOST:
        return JSONResponse({"detail": "Local connections only"}, status_code=403)
    authority = request.headers.get("host")
    if authority == f"{HOST}:{PORT}" and request.method in {"GET", "HEAD"} and request.url.path == "/":
        return RedirectResponse(f"{ORIGIN}/")
    if authority != AUTHORITY or request.headers.get("origin", ORIGIN) != ORIGIN:
        return JSONResponse({"detail": "Use localhost"}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    )
    return response


@app.get("/")
async def root():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/favicon.ico")
async def favicon():
    return FileResponse(STATIC_DIR / "favicon.ico")


def open_browser():
    webbrowser.open(f"{ORIGIN}/")


def main():
    handlers = [logging.StreamHandler(sys.stderr)] if sys.stderr else []
    try:
        handlers.append(RotatingFileHandler(
            LOG_FILE, maxBytes=1_000_000, backupCount=2, encoding="utf-8",
        ))
    except OSError:
        pass
    logging.basicConfig(level=logging.INFO, handlers=handlers)

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind((HOST, PORT))
            listener.listen()
        except OSError:
            show_message("PassReader", f"Порт {PORT} уже занят.", error=True)
            return

        server = uvicorn.Server(uvicorn.Config(
            app, host=HOST, port=PORT, proxy_headers=False, access_log=False,
            log_config=None, ws="none",
        ))
        tray = None
        if TrayIcon.is_supported():
            tray = TrayIcon(
                icon_path=ICON_PATH, tooltip=f"PassReader | {ORIGIN}",
                on_open=open_browser, on_exit=lambda: setattr(server, "should_exit", True),
            )
            tray.start()

        def open_when_ready():
            if server.started and not server.should_exit:
                open_browser()
            elif not server.should_exit:
                timer = threading.Timer(0.1, open_when_ready)
                timer.daemon = True
                timer.start()

        try:
            open_when_ready()
            server.run(sockets=[listener])
        finally:
            server.should_exit = True
            if tray:
                tray.stop()


if __name__ == "__main__":
    main()
