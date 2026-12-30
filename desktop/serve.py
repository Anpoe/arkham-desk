"""Local service owned by the desktop process. Never attach to a running server."""
import asyncio
import os
from pathlib import Path
import socket
import sys
import threading

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))  # -I excludes the working directory and user site.
HOST = "127.0.0.1"


def serve(home: Path, port: int, public_port=None):
    channel = sys.stdout
    sys.stdout = sys.stderr
    address = f"{HOST}:{public_port or port}"
    origin = f"http://{address}"
    # Bind before migrating or starting the library scanner. Only this child
    # can announce readiness over the pipe, even when a port is occupied.
    listener = socket.socket()
    if os.name == "nt":
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    else:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        listener.bind((HOST, port))
    except OSError:
        print("BUSY", file=channel, flush=True)
        raise

    import imageio_ffmpeg
    import uvicorn
    from starlette.responses import PlainTextResponse

    library = home / "library"
    for section in ("books", "maps", "tokens", "models", "audio", "gallery"):
        (library / section).mkdir(parents=True, exist_ok=True)
    ffmpeg = next((Path(imageio_ffmpeg.__file__).parent / "binaries").glob("ffmpeg-*"))
    # An existing desktop profile keeps its original filename and WAL.
    legacy = (home / "data/grimoire.db").exists() and not (home / "data/ARKHAM.db").exists()
    os.environ.update(
        ARKHAM_DESKTOP="false" if legacy else "true",
        LIBRARY_PATH=str(library), DATA_PATH=str(home / "data"),
        DATABASE_URL="", VALKEY_URL="", BACKUP_DIR="", BASE_URL=origin,
        DISABLE_VERSION_CHECKING="true", OCR_LANGUAGES="chi_sim+eng",
        FFMPEG_BINARY=str(ffmpeg), WORKERS="1",
    )
    from backend.main import app
    from sharing import Sharing

    async def local_app(scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            headers = dict(scope["headers"])
            if (headers.get(b"host") != address.encode() or
                    headers.get(b"origin", origin.encode()) != origin.encode()):
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                else:
                    await PlainTextResponse("Forbidden", status_code=403)(scope, receive, send)
                return
            # Shared listeners call app directly and never acquire this capability.
            scope["arkham.host_mcp"] = b"origin" not in headers
            scope["arkham.local"] = headers.get(b"origin") == origin.encode()
        await app(scope, receive, send)

    class DesktopServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if self.started:
                print("READY", file=channel, flush=True)

        async def main_loop(self):
            loop = asyncio.get_running_loop()
            shares = Sharing(self, app, home, port, channel)

            def watch_parent():
                try:
                    for line in sys.stdin.buffer:
                        loop.call_soon_threadsafe(shares.command, line.decode("ascii").strip())
                finally:
                    self.should_exit = True

            threading.Thread(target=watch_parent, daemon=True).start()
            try:
                await super().main_loop()
            finally:
                await shares.close()

    server = DesktopServer(uvicorn.Config(
        local_app, host=HOST, port=port, access_log=False, proxy_headers=False,
        timeout_graceful_shutdown=5,
    ))

    server.run(sockets=[listener])
    if not server.started:
        raise SystemExit(1)


if __name__ == "__main__":
    serve(Path(sys.argv[1]).resolve(), int(sys.argv[2]))
