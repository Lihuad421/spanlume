"""One launcher for the Python package, source tree and Windows bundle."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import socket
import sys
import threading
import webbrowser
from contextlib import suppress
from pathlib import Path

import uvicorn

from spanlume.api import create_app
from spanlume.demo import export_example


def default_storage() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent / "spanlume-data" / "traces.sqlite"
    return Path.cwd() / "spanlume-data" / "traces.sqlite"


def exit_on_eof(server: uvicorn.Server, fd: int) -> None:
    """Let an IDE or test harness own the process lifetime without an HTTP shutdown route."""
    loop = asyncio.get_running_loop()

    def monitor():
        # Use the raw descriptor so this daemon cannot hold a stdin buffer lock
        # when the user stops the server with Ctrl+C instead of closing the pipe.
        with suppress(OSError):
            while os.read(fd, 4096):
                pass
        with suppress(RuntimeError):  # The server may have already stopped.
            loop.call_soon_threadsafe(setattr, server, "should_exit", True)

    threading.Thread(target=monitor, name="spanlume-lifetime", daemon=True).start()


async def run(options):
    app = create_app(options.database, demo=not options.empty)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", options.port))
        # Queue connections before publishing the assigned port to scripts.
        sock.listen(128)
        port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                host="127.0.0.1",
                port=port,
                access_log=False,
                proxy_headers=False,
                server_header=False,
                loop="asyncio",
                http="h11",
                ws="none",
                lifespan="on",
                log_level="warning",
                limit_concurrency=64,
                timeout_graceful_shutdown=3,
            )
        )
        print(
            f"Spanlume  |  {url}/\nOTLP/HTTP |  {url}/v1/traces\nDatabase  |  {options.database.resolve()}\nClose this window or press Ctrl+C to stop.",
            flush=True,
        )

        async def launch():
            while not server.started and not server.should_exit:
                await asyncio.sleep(0.05)
            if server.started:
                await asyncio.to_thread(webbrowser.open, url + "/")

        if options.exit_on_stdin_eof:
            exit_on_eof(server, sys.stdin.fileno())
        task = asyncio.create_task(launch()) if options.open else None
        try:
            await server.serve(sockets=[sock])
        finally:
            if task:
                task.cancel()


def main():
    parser = argparse.ArgumentParser(description="Spanlume · local OTLP/HTTP trace lab")
    parser.add_argument("--database", type=Path, default=default_storage())
    parser.add_argument("--port", type=int, default=0, help="loopback TCP port, 0 selects a free one")
    parser.add_argument(
        "--open",
        action=argparse.BooleanOptionalAction,
        default=getattr(sys, "frozen", False),
        help="open the default browser after startup (enabled by default only for the standalone app)",
    )
    parser.add_argument(
        "--empty", action="store_true", help="start on the local workspace without seeding the demo"
    )
    parser.add_argument(
        "--example", action="store_true", help="write one generated OTLP fixture to stdout and exit"
    )
    parser.add_argument(
        "--exit-on-stdin-eof",
        action="store_true",
        help="stop gracefully when a supervising process closes its stdin pipe",
    )
    options = parser.parse_args()
    if options.example:
        print(json.dumps(export_example(), ensure_ascii=True))
        return
    if not 0 <= options.port <= 65535:
        parser.error("Port must be between 0 and 65535")
    try:
        asyncio.run(run(options))
    except KeyboardInterrupt:
        return
    except OSError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
