from __future__ import annotations

import gzip
import json
from dataclasses import asdict

import pytest
from google.rpc.status_pb2 import Status
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
    ExportTraceServiceRequest,
    ExportTraceServiceResponse,
)

from spanlume.demo import export_example, request
from spanlume.otlp import JSON, MAX_BODY, PROTO, WireError, decode, failure, response


def binary():
    message = ExportTraceServiceRequest()
    group = message.resource_spans.add()
    group.resource.attributes.add(key="service.name").value.string_value = "orders"
    row = group.scope_spans.add().spans.add()
    row.trace_id = bytes.fromhex("12" * 16)
    row.span_id = bytes.fromhex("3a" * 8)
    row.start_time_unix_nano = 1788424560000123456
    row.end_time_unix_nano = row.start_time_unix_nano + 52
    row.kind = 2
    row.name = "POST /checkout?token=hidden"
    row.status.code = 2
    row.attributes.add(key="db.statement").value.string_value = "private text"
    row.attributes.add(key="http.request.header.authorization").value.string_value = "Bearer hidden"
    row.attributes.add(key="http.response.status_code").value.int_value = 500
    row.events.add(name="timeout", time_unix_nano=row.start_time_unix_nano + 5)
    row.links.add(trace_id=bytes.fromhex("7f" * 16), span_id=bytes.fromhex("3c" * 8))
    return message.SerializeToString()


def test_protobuf_decoding_preserves_nanoseconds_and_discards_unselected_fields():
    row = decode(gzip.compress(binary()), PROTO, "gzip").spans[0]
    assert row.duration == 52
    assert row.events[0]["time"] == row.start + 5
    assert row.name == "POST /checkout"
    assert row.links[0]["sid"] == "3c" * 8
    assert row.attrs == {"http.response.status_code": 500}
    assert "hidden" not in str(asdict(row)) and "private text" not in str(asdict(row))


def test_fixture_round_trips_ids_and_timestamps():
    example = export_example()
    for r in example["resourceSpans"]:
        for row in r["scopeSpans"][0]["spans"]:
            row["traceId"] = row["traceId"].upper()
    decoded = decode(json.dumps(example).encode(), JSON)
    assert decoded.rejected == 0
    assert {s.sid: s for s in decoded.spans} == {s.sid: s for s in request(239)}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("traceId", "0" * 32),
        ("spanId", "not-an-id"),
        ("parentSpanId", None),
        ("endTimeUnixNano", "1"),
        ("startTimeUnixNano", 1.5),
        ("startTimeUnixNano", True),
        ("kind", "SPAN_KIND_SERVER"),
        ("status", {"code": 29}),
        ("attributes", False),
        ("links", [[]]),
    ],
)
def test_a_bad_record_does_not_discard_good_siblings(field, value):
    payload = export_example()
    payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0][field] = value
    result = decode(json.dumps(payload).encode(), JSON)
    assert result.rejected == 1 and len(result.spans) == 14


def test_compressed_data_is_bounded_before_json_decoding():
    packed = gzip.compress(b"A" * (MAX_BODY + 1))
    with pytest.raises(WireError) as exc:
        decode(packed, JSON, "gzip")
    assert exc.value.code == 413
    for value in [packed[:8], gzip.compress(b"{}") * 2, b"abc"]:
        with pytest.raises(WireError):
            decode(value, JSON, "gzip")
    with pytest.raises(WireError):
        decode(b"{}", "text/plain")
    with pytest.raises(WireError):
        decode(b"{}", JSON, "br")


def test_whole_document_failures_never_become_empty_success():
    for bad in [
        b"null",
        b"[]",
        b"NaN",
        b'{"a":0,"a":1}',
        b'{"resourceSpans":null}',
        b'{"resourceSpans":[1]}',
    ]:
        with pytest.raises(WireError):
            decode(bad, JSON)
    with pytest.raises(WireError):
        decode(b"\\x00", PROTO)
    assert not decode(b"{}", JSON).spans and not decode(b"", PROTO).spans


def test_success_and_failures_use_the_original_media():
    assert response(JSON, 0) == b"{}" and response(PROTO, 0) == b""
    assert json.loads(response(JSON, 2))["partialSuccess"]["rejectedSpans"] == "2"
    assert (
        ExportTraceServiceResponse.FromString(response(PROTO, 2)).partial_success.rejected_spans == 2
    )
    assert Status.FromString(failure(PROTO, WireError("Busy", 503))).code == 14
