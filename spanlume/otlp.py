"""A bounded trace-only OTLP/HTTP adapter. Unknown fields never reach storage."""

from __future__ import annotations

import base64
import binascii
import json
import math
import re
import zlib
from dataclasses import dataclass
from typing import Any

from google.protobuf.json_format import MessageToDict
from google.protobuf.message import DecodeError
from google.rpc.status_pb2 import Status
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
    ExportTraceServiceRequest,
    ExportTraceServiceResponse,
)

from .model import MAX_BATCH, Span, clean, valid_id

MAX_BODY = 4 * 1024 * 1024
JSON = "application/json"
PROTO = "application/x-protobuf"

# No headers, URLs, exception text, raw SQL, arbitrary resource fields or baggage.
KEEP = frozenset(
    {
        "http.route",
        "http.request.method",
        "http.method",
        "http.response.status_code",
        "http.status_code",
        "rpc.system",
        "rpc.method",
        "rpc.service",
        "db.system",
        "db.system.name",
        "db.operation",
        "db.operation.name",
        "db.response.status_code",
        "cache.hit",
        "messaging.system",
        "messaging.operation.type",
        "error.type",
        "network.protocol.name",
        "server.port",
        "deployment.environment.name",
        "service.version",
        "spanlume.phase",
        "spanlume.retry",
        "spanlume.shard",
        "spanlume.rows",
    }
)


class WireError(ValueError):
    def __init__(self, message: str, code: int = 400):
        self.code = code
        super().__init__(message)


def body(raw: bytes, encoding: str) -> bytes:
    if len(raw) > MAX_BODY:
        raise WireError("Request exceeds 4 MiB", 413)
    if encoding in ("", "identity"):
        return raw
    if encoding != "gzip":
        raise WireError("Only identity and gzip are supported", 415)
    try:
        unpacker = zlib.decompressobj(16 + zlib.MAX_WBITS)
        expanded = unpacker.decompress(raw, MAX_BODY + 1)
    except zlib.error as exc:
        raise WireError("Invalid gzip data") from exc
    if len(expanded) > MAX_BODY or unpacker.unconsumed_tail:
        raise WireError("Expanded request exceeds 4 MiB", 413)
    if not unpacker.eof or unpacker.unused_data:
        raise WireError("Truncated or concatenated gzip data")
    return expanded


def obj(value) -> dict:
    if not isinstance(value, dict):
        raise WireError("Expected a JSON object")
    return value


def array(value, key) -> list:
    seq = obj(value).get(key, [])
    if not isinstance(seq, list):
        raise WireError("Expected an array")
    return seq


def integer(v: Any) -> int:
    if type(v) is int:
        return v
    if isinstance(v, str) and len(v) <= 20 and v.isascii() and v.isdecimal():
        return int(v)
    raise ValueError("Expected an unsigned integer")


def enum(v: Any) -> int:
    if type(v) is not int:
        raise ValueError("Enums must be integers")
    return v


def identifier(v: Any, width: int, binary: bool) -> str:
    if not isinstance(v, str) or len(v) > 64:
        raise ValueError("Invalid identifier")
    value = base64.b64decode(v, validate=True).hex() if binary else v.lower()
    if not valid_id(value, width):
        raise ValueError("Invalid identifier")
    return value


def scalar(raw: Any):
    if not isinstance(raw, dict) or len(raw) != 1:
        return None
    key, value = next(iter(raw.items()))
    if key == "stringValue" and isinstance(value, str):
        return clean(value.split("?", 1)[0], 112)
    if key == "intValue" and (
        type(value) is int or (isinstance(value, str) and re.fullmatch("-?[0-9]{1,19}", value))
    ):
        num = int(value)
        if abs(num) <= 2**53 - 1:
            return num
    if (
        key == "doubleValue"
        and type(value) in (int, float)
        and abs(value) < 1e50
        and math.isfinite(value)
    ):
        return value
    if key == "boolValue" and isinstance(value, bool):
        return value
    return None


def attributes(source: dict, keep: frozenset[str]) -> dict:
    out = {}
    for pair in array(source, "attributes")[:128]:
        if not isinstance(pair, dict):
            continue
        key = pair.get("key")
        if isinstance(key, str) and key in keep:
            value = scalar(pair.get("value"))
            if value is not None:
                out[key] = value
    return out


def parse(raw: dict, resource: dict, binary: bool) -> Span:
    data = obj(raw)
    if "startTimeUnixNano" not in data or "endTimeUnixNano" not in data:
        raise ValueError("Missing timestamp")
    t0 = integer(data["startTimeUnixNano"])
    t1 = integer(data["endTimeUnixNano"])
    parent = data.get("parentSpanId", "")
    events = []
    for event in array(data, "events")[:16]:
        e = obj(event)
        when = integer(e.get("timeUnixNano", t0))
        if t0 <= when <= t1:
            events.append({"time": when, "name": clean(e.get("name"), 78, "event")})
    links = []
    for link in array(data, "links")[:8]:
        other = obj(link)
        links.append(
            {
                "trace": identifier(other.get("traceId"), 32, binary),
                "sid": identifier(other.get("spanId"), 16, binary),
            }
        )
    return Span(
        trace=identifier(data.get("traceId"), 32, binary),
        sid=identifier(data.get("spanId"), 16, binary),
        parent=identifier(parent, 16, binary) if parent != "" else "",
        service=clean(resource.get("service.name"), 72, "unknown_service").split("?")[0]
        or "unknown_service",
        version=clean(resource.get("service.version"), 40),
        name=clean(
            data["name"].split("?", 1)[0] if isinstance(data.get("name"), str) else "",
            140,
            "(unnamed)",
        ),
        start=t0,
        end=t1,
        status=enum(obj(data.get("status", {})).get("code", 0)),
        kind=enum(data.get("kind", 0)),
        attrs=attributes(data, KEEP),
        events=events,
        links=links,
    )


@dataclass(slots=True)
class Batch:
    spans: list[Span]
    rejected: int = 0


def unique(pairs: list) -> dict:
    result = {}
    for k, v in pairs:
        if k in result:
            raise WireError("Duplicate JSON field")
        result[k] = v
    return result


def invalid_number(_: str):
    raise WireError("Non-finite JSON numbers are not supported")


def decode(raw: bytes, media: str, encoding: str = "") -> Batch:
    payload = body(raw, encoding)
    binary = media == PROTO
    if not binary and media != JSON:
        raise WireError("Unsupported OTLP media type", 415)
    try:
        if binary:
            message = ExportTraceServiceRequest.FromString(payload)
            if (
                len(message.resource_spans) > MAX_BATCH
                or sum(len(r.scope_spans) for r in message.resource_spans) > MAX_BATCH
            ):
                raise WireError("Resource or scope count exceeds 4096", 413)
            if sum(len(s.spans) for r in message.resource_spans for s in r.scope_spans) > MAX_BATCH:
                raise WireError("At most 4096 spans per request", 413)
            data = MessageToDict(message, use_integers_for_enums=True)
        else:
            data = json.loads(
                payload.decode("utf-8-sig"), object_pairs_hook=unique, parse_constant=invalid_number
            )
    except WireError:
        raise
    except (ValueError, UnicodeError, RecursionError, DecodeError) as exc:
        raise WireError("Malformed OTLP request") from exc
    result = Batch([])
    for resource in array(data, "resourceSpans"):
        tags = attributes(
            obj(resource).get("resource", {}), frozenset({"service.name", "service.version"})
        )
        for scope in array(resource, "scopeSpans"):
            for raw_span in array(scope, "spans"):
                if len(result.spans) + result.rejected >= MAX_BATCH:
                    raise WireError("At most 4096 spans per request", 413)
                try:
                    result.spans.append(parse(raw_span, tags, binary))
                except (ValueError, TypeError, OverflowError, binascii.Error):
                    result.rejected += 1
    return result


def failure(media: str, issue: WireError) -> bytes:
    status = Status(code={413: 8, 503: 14}.get(issue.code, 3), message=str(issue))
    if media == PROTO:
        return status.SerializeToString()
    return json.dumps(MessageToDict(status), separators=(",", ":")).encode()


def response(media: str, rejected: int) -> bytes:
    ack = ExportTraceServiceResponse()
    if rejected:
        ack.partial_success.rejected_spans = rejected
        ack.partial_success.error_message = "Invalid, conflicting or over-limit spans were skipped."
    if media == PROTO:
        return ack.SerializeToString()
    return json.dumps(MessageToDict(ack), separators=(",", ":")).encode()
