"""Exercise the real launcher, HTTP parsing, gzip and server-sent events."""

from __future__ import annotations

import gzip
import http.client
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from spanlume.demo import export_example


@contextmanager
def server(tmp_path: Path):
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "spanlume",
            "--no-open",
            "--exit-on-stdin-eof",
            "--port",
            "0",
            "--empty",
            "--database",
            str(tmp_path / "trace.sqlite"),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            line = pool.submit(proc.stdout.readline)
            try:
                ready = line.result(timeout=20)
            except TimeoutError:
                proc.kill()
                raise
        match = re.search(r"http://127\.0\.0\.1:(\d+)", ready)
        assert match, ready
        yield int(match[1])
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=12)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
            raise
        finally:
            proc.stdout.close()
            proc.stderr.close()
    assert proc.returncode == 0


def test_supervisor_eof_releases_storage_and_preserves_persisted_spans(tmp_path):
    with server(tmp_path) as port:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.request(
                "POST",
                "/v1/traces",
                json.dumps(export_example()),
                {"Content-Type": "application/json"},
            )
            assert conn.getresponse().status == 200
        finally:
            conn.close()
    old = tmp_path / "trace.sqlite"
    assert old.exists()
    moved = old.rename(tmp_path / "closed.sqlite")
    moved.rename(old)
    with server(tmp_path) as port:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.request("GET", "/api/info?space=local")
            assert json.loads(conn.getresponse().read())["inserted"] == 15
        finally:
            conn.close()


def test_revision_stream_tracks_ingest_without_exposing_span_content(tmp_path):
    with server(tmp_path) as port:
        events = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        intake = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            events.request("GET", "/api/events?space=local")
            result = events.getresponse()
            assert result.getheader("Content-Type").startswith("text/event-stream")
            assert result.readline() == b"retry: 3000\n"
            data = gzip.compress(json.dumps(export_example()).encode())
            intake.request(
                "POST",
                "/v1/traces",
                data,
                headers={"Content-Type": "application/json", "Content-Encoding": "gzip"},
            )
            ack = intake.getresponse()
            assert ack.status == 200 and ack.read() == b"{}"
            assert [result.readline() for _ in range(5)] == [
                b"\n",
                b"id: 1\n",
                b"event: revision\n",
                b"data: 1\n",
                b"\n",
            ]
            intake.request("GET", "/api/info?space=local")
            assert json.loads(intake.getresponse().read())["inserted"] == 15
        finally:
            events.close()
            intake.close()
