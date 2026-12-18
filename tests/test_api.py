from __future__ import annotations

import gzip
import json

import httpx
import pytest
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceResponse

from spanlume.api import create_app
from spanlume.demo import export_example, request
from spanlume.otlp import JSON, PROTO
from tests.test_otlp import binary

pytestmark = pytest.mark.anyio


async def test_target_inversion_uses_the_same_workspace_and_filters(client):
    await client.post("/v1/traces", json=export_example())
    payload = {"targets": {"ledger-db": 50}, "focus": "ledger-db", "slo": 600_000}
    url = "/api/budget?space=local"
    assert (await client.post(url + "&service=missing", json=payload)).json()["eligible"] == 0
    assert (await client.post(url, json={**payload, "focus": "other"})).status_code == 422
    result = (await client.post(url, json=payload)).json()
    assert result["revision"] == 1 and result["affected"] == result["eligible"] == 1
    assert result["policies"]["compact"]["minimum"] <= 50
    assert result["policies"]["pinned"]["minimum"] is None


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client(tmp_path):
    transport = httpx.ASGITransport(app=create_app(tmp_path / "lab.sqlite", demo=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:9000") as session:
        yield session


async def test_otlp_retry_and_mixed_record_response(client):
    data = export_example()
    url = "/v1/traces"
    r = await client.post(url, json=data)
    assert r.status_code == 200 and r.json() == {}
    assert r.headers["x-spanlume-inserted"] == "15"
    assert (await client.post(url, json=data)).headers["x-spanlume-duplicates"] == "15"
    rows = [s for r in data["resourceSpans"] for group in r["scopeSpans"] for s in group["spans"]]
    rows[0]["name"] = "conflicting operation"
    rows[1]["traceId"] = "0" * 32
    mixed = await client.post(url, json=data)
    assert mixed.status_code == 200
    assert mixed.json()["partialSuccess"]["rejectedSpans"] == "2"
    stats = (await client.get("/api/info?space=local")).json()
    assert stats["inserted"] == 15 and stats["duplicates"] == 28 and stats["rejected"] == 2
    assert (await client.get("/api/info?space=demo")).json()["count"] == 0


async def test_binary_request_and_error_response(client):
    headers = {"Content-Type": PROTO, "Content-Encoding": "gzip"}
    res = await client.post("/v1/traces", content=gzip.compress(binary()), headers=headers)
    assert res.status_code == 200 and res.headers["content-type"] == PROTO
    assert not ExportTraceServiceResponse.FromString(res.content).HasField("partial_success")
    err = await client.post("/v1/traces", content=b"!z", headers=headers)
    assert err.status_code == 400 and err.headers["content-type"] == PROTO
    assert (
        await client.post("/v1/traces", content=b"", headers={"Content-Type": "text/plain"})
    ).status_code == 415


async def test_browser_isolation_and_input_validation(client):
    assert (await client.get("/healthz", headers={"Host": "remote.invalid"})).status_code == 400
    for headers in [{"Origin": "https://remote.invalid"}, {"Sec-Fetch-Site": "cross-site"}]:
        assert (await client.post("/v1/traces", json={}, headers=headers)).status_code == 403
    home = await client.get("/healthz")
    assert (
        home.headers["x-frame-options"] == "DENY"
        and "connect-src 'self'" in home.headers["content-security-policy"]
    )
    assert (await client.get("/api/info?space=other")).status_code == 422
    assert (await client.get("/api/traces?before=1&after=2")).status_code == 422
    assert (await client.get("/api/trace/invalid")).status_code == 404
    assert (await client.post("/api/replay", json={"targets": {"service": -20}})).status_code == 422
    assert (await client.post("/api/replay", json={"targets": {"service": True}})).status_code == 422
    assert (await client.post("/api/replay", json={"data": "x" * 66000})).status_code == 413


async def test_trace_drilldown_projection_and_export(client):
    data = export_example()
    ack = await client.post(
        "/v1/traces",
        headers={"Content-Type": JSON, "Content-Encoding": "gzip"},
        content=gzip.compress(json.dumps(data).encode()),
    )
    assert ack.status_code == 200
    listing = (await client.get("/api/traces?space=local&q=lock&minimum=500000&outcome=error")).json()
    assert listing["matched"] == 1
    tid = listing["rows"][0]["trace"]
    assert tid == request(239)[0].trace
    doc = (await client.get(f"/api/trace/{tid}?space=local")).json()
    assert doc["duration"] == 749000 and len(doc["spans"]) == 15
    scenario = {"targets": {"ledger-db": 50}, "policy": "compact"}
    r = await client.post(f"/api/trace/{tid}/replay?space=local", json=scenario)
    assert r.json()["projected"] == 582000
    projected = await client.post("/api/replay?space=local", json=scenario)
    assert projected.json()["summary"]["compact"]["quantiles"]["p95"] == r.json()["projected"]
    exported = await client.get(f"/api/trace/{tid}/export?space=local")
    assert exported.json() == data
    topology = (await client.get("/api/overview?space=local")).json()
    assert len(topology["services"]) == 9 and topology["edges"]


async def test_notebook_prevents_stale_updates(client):
    await client.post("/v1/traces", json=export_example())
    row = request(239)[0]
    endpoint = f"/api/trace/{row.trace}/notes?space=local"
    note = {
        "title": "Lock queue",
        "body": "Check revision",
        "sid": row.sid,
        "targets": {"ledger-db": 25},
    }
    created = (await client.post(endpoint, json=note)).json()
    head = endpoint + "&note_id=" + created["id"]
    payload = {**note, "revision": 1, "state": "verified"}
    assert (await client.post(head, json=payload)).json()["revision"] == 2
    stale = await client.post(head, json=payload)
    assert stale.status_code == 409 and stale.json()["latest"] == 2
    assert len((await client.get("/api/notes?space=local")).json()) == 1
    assert len((await client.get("/api/notes?space=local&note_id=" + created["id"])).json()) == 2
    assert (await client.get("/api/notes?space=demo")).json() == []
