"""Black-box check of the installed wheel or Windows executable, with a disposable database."""

from __future__ import annotations

import argparse
import gzip
import http.client
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def check(port, wheel):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=25)

    def get(path):
        conn.request("GET", path)
        response = conn.getresponse()
        assert response.status == 200, (path, response.status)
        return response.read()

    try:
        assert json.loads(get("/healthz"))["ok"]
        assert b"/assets/app.js" in get("/")
        assert b"Spanlume" in get("/assets/app.js")
        assert b"waterfall" in get("/assets/app.css")
        notices = get("/assets/licenses.txt")
        assert all(name in notices for name in (b"react-dom", b"lucide-react", b"@fontsource"))
        if not wheel:
            assert b"Python 3" in notices
        assert json.loads(get("/api/info?space=demo"))["count"] == 240
        example = get("/api/example")
        for index in range(2):
            conn.request(
                "POST",
                "/v1/traces",
                gzip.compress(example),
                headers={"Content-Type": "application/json", "Content-Encoding": "gzip"},
            )
            reply = conn.getresponse()
            assert reply.status == 200 and json.loads(reply.read()) == {}
            count_header = "X-Spanlume-" + ("inserted" if index == 0 else "duplicates")
            assert int(reply.getheader(count_header)) == 15
        assert json.loads(get("/api/info?space=local"))["count"] == 1
        conn.request(
            "POST",
            "/api/replay?space=demo",
            json.dumps({"targets": {"ledger-db": 50}}),
            headers={"Content-Type": "application/json"},
        )
        report = json.loads(conn.getresponse().read())
        assert report["eligible"] == 236
        assert report["summary"]["compact"]["quantiles"]["p95"] == 483000
        conn.request(
            "POST",
            "/api/budget?space=demo",
            json.dumps({"targets": {"ledger-db": 50}, "focus": "ledger-db", "slo": 500000}),
            headers={"Content-Type": "application/json"},
        )
        evidence = json.loads(conn.getresponse().read())["policies"]
        assert evidence["compact"]["minimum"] == 43
        assert evidence["pinned"]["minimum"] is None
        print("OK: assets, notices, HTTP, demo, OTLP, idempotence, replay and threshold search")
    finally:
        conn.close()


def stop_stalled(child):
    if child.poll() is not None:
        return
    if sys.platform == "win32":
        # A one-file executable has a bootloader parent and a worker.
        subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], check=False)
    else:
        child.kill()


def run(executable: Path, wheel: bool):
    with tempfile.TemporaryDirectory() as folder:
        cmd = [
            str(executable),
            "--no-open",
            "--exit-on-stdin-eof",
            "--database",
            str(Path(folder) / "traces.sqlite"),
        ]
        with subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=folder
        ) as child:
            try:
                with ThreadPoolExecutor(1) as pool:
                    line = pool.submit(child.stdout.readline)
                    try:
                        url = line.result(timeout=60)
                    except TimeoutError:
                        stop_stalled(child)
                        raise
                match = re.search(r"http://127\.0\.0\.1:(\d+)", url)
                assert match, url
                check(int(match[1]), wheel)
            finally:
                child.stdin.close()
                try:
                    child.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    stop_stalled(child)
                    raise
            assert child.returncode == 0, child.returncode


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("executable", type=Path)
    parser.add_argument("--wheel", action="store_true", help="check an installed console script")
    args = parser.parse_args()
    run(args.executable.resolve(), args.wheel)
