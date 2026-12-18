"""Deterministic synthetic request generator. No production traffic or identifiers."""

from __future__ import annotations

import hashlib
import random
from collections import defaultdict

from .model import Span
from .store import Store

EPOCH = 1_788_480_000_000_000_000
COUNT = 240
MS = 1_000_000


def request(index: int, base: int = EPOCH) -> list[Span]:
    rnd = random.Random(83019 + index)
    demo = index == COUNT - 1
    release = "v1.9.0" if index >= 130 else "v1.8.4"
    checkout = index % 5 != 0
    cold = index % 7 in (2, 3) or demo
    pay_fail = checkout and index % 31 == 8
    retry = checkout and (index % 13 == 7 or demo)
    new = release == "v1.9.0"
    trace = hashlib.blake2b(f"spanlume/atlas/{index}".encode(), digest_size=16).hexdigest()
    origin = base + index * 7_500 * MS + rnd.randrange(600) * MS
    spans = []
    ids = {}

    def sid(key):
        if key not in ids:
            ids[key] = hashlib.sha256((trace + key).encode()).hexdigest()[:16]
        return ids[key]

    def add(
        key,
        parent,
        service,
        name,
        start,
        duration,
        attrs=None,
        *,
        fail=False,
        kind=2,
        events=(),
        links=(),
    ):
        offset = origin + round(start * MS)

        def log(text, at):
            return {"time": offset + round(duration * at * MS), "name": text}

        spans.append(
            Span(
                trace,
                sid(key),
                sid(parent) if parent else "",
                service,
                name,
                offset,
                offset + round(duration * MS),
                2 if fail else 1,
                kind,
                release,
                attrs or {},
                [log(text, at) for text, at in events],
                [{"trace": trace, "sid": sid(other)} for other in links],
            )
        )

    if not checkout:
        elapsed = rnd.randrange(26, 59) + (rnd.randrange(29, 75) if cold else 4)
        add(
            "root",
            "",
            "edge-gateway",
            "GET /v1/catalog/{sku}",
            0,
            elapsed + 13,
            {"http.request.method": "GET", "http.response.status_code": 200},
        )
        add("lookup", "root", "catalog", "Catalog.GetProduct", 6, elapsed, {"rpc.system": "grpc"})
        add(
            "cache",
            "lookup",
            "redis",
            "GET product",
            9,
            5,
            {"cache.hit": not cold, "db.system.name": "redis"},
            kind=3,
        )
        if cold:
            add(
                "read",
                "lookup",
                "ledger-db",
                "SELECT product",
                19,
                elapsed - 19,
                {"db.operation.name": "SELECT", "db.system.name": "postgresql"},
                kind=3,
            )
        return spans
    jitter = rnd.randrange
    auth = 21 if demo else jitter(10, 32)
    start = auth + 17
    fan = start + 19
    price = jitter(57, 121)
    stock = jitter(91, 156)
    if cold:
        stock += jitter(28, 50)
        if new:
            stock += jitter(93, 196)
    if demo:
        price = 168
        stock = 324
    ship = jitter(42, 129)
    add("auth", "root", "edge-gateway", "Verify session", 5, auth, {"spanlume.phase": "auth"}, kind=1)
    add(
        "check",
        "auth",
        "redis",
        "GET session",
        8,
        auth - 5,
        {"db.system.name": "redis", "cache.hit": True},
        kind=3,
    )
    add(
        "prices",
        "order",
        "pricing",
        "Price.Quote",
        fan,
        price,
        {"rpc.system": "grpc", "rpc.method": "Quote"},
    )
    add(
        "discount",
        "prices",
        "pricing",
        "Evaluate rules",
        fan + 6,
        price - 18,
        {"spanlume.rows": jitter(1, 42)},
        kind=1,
    )
    add(
        "stock",
        "order",
        "inventory",
        "Inventory.Reserve",
        fan + 7,
        stock,
        {
            "rpc.system": "grpc",
            "rpc.method": "Reserve",
            "spanlume.shard": "west-02" if cold else "east-01",
        },
        events=(("reservation.accepted", 0.97),),
    )
    add(
        "cache",
        "stock",
        "redis",
        "MGET availability",
        fan + 15,
        9,
        {"db.system.name": "redis", "cache.hit": not cold},
        kind=3,
    )
    if cold:
        grab = stock - 45
        add(
            "lock",
            "stock",
            "ledger-db",
            "UPDATE stock · lock",
            fan + 31,
            grab,
            {
                "db.system.name": "postgresql",
                "db.operation.name": "UPDATE",
                "spanlume.rows": jitter(1, 6),
                "spanlume.shard": "west-02",
            },
            kind=3,
            events=(("lock.request", 0.04), ("lock.acquired", 0.91)),
        )
    else:
        add(
            "write",
            "stock",
            "ledger-db",
            "UPDATE stock",
            fan + 24,
            stock - 30,
            {"db.system.name": "postgresql", "db.operation.name": "UPDATE"},
            kind=3,
        )
    add("quote", "order", "catalog", "Shipping.Options", fan + 15, ship, {"rpc.system": "grpc"})
    join = fan + max(price, stock + 7, ship + 15)
    started = join + jitter(6, 22)
    bill = 179 if demo else jitter(76, 165)
    if retry:
        bill += 69
    if pay_fail:
        bill += 190
    add(
        "pay",
        "order",
        "payments",
        "Payments.Authorize",
        started,
        bill,
        {"spanlume.retry": int(retry), "rpc.system": "grpc"},
        fail=pay_fail,
        events=(("attempt.failed", 0.38), ("retry.scheduled", 0.42))
        if retry
        else (("authorization.response", 0.96),),
        links=("stock",),
    )
    risk = 44 if demo else jitter(19, 48)
    add("risk", "pay", "risk-engine", "Risk.Evaluate", started + 6, risk, {"rpc.system": "grpc"})
    if retry:
        add(
            "try",
            "pay",
            "payments",
            "Issuer attempt 1",
            started + risk + 10,
            45,
            {"error.type": "timeout"},
            fail=True,
            kind=3,
        )
    at = started + risk + (69 if retry else 10)
    add(
        "issuer",
        "pay",
        "payments",
        "Issuer exchange",
        at,
        started + bill - at - 6,
        {"http.response.status_code": 502 if pay_fail else 200},
        kind=3,
        fail=pay_fail,
    )
    finish = started + bill
    if not pay_fail:
        record = jitter(30, 75)
        add(
            "commit",
            "order",
            "ledger-db",
            "INSERT order",
            finish + 10,
            record,
            {"db.system.name": "postgresql", "db.operation.name": "INSERT", "spanlume.rows": 1},
            kind=3,
        )
        finish += 10 + record
    total = finish + 17
    add(
        "order",
        "root",
        "checkout-api",
        "Checkout.PlaceOrder",
        start,
        total - start,
        {"rpc.method": "PlaceOrder", "rpc.system": "grpc"},
        fail=pay_fail,
        events=(("fanout.join", (join - start) / (total - start)),),
    )
    add(
        "root",
        "",
        "edge-gateway",
        "POST /v1/checkout",
        0,
        total + 14,
        {
            "http.route": "/v1/checkout",
            "http.request.method": "POST",
            "http.response.status_code": 503 if pay_fail else 201,
            "deployment.environment.name": "demo",
        },
        fail=pay_fail,
        events=(("request.received", 0.01), ("response.sent", 0.99)),
    )
    return spans


def fixtures() -> list[Span]:
    records = [s for i in range(COUNT) for s in request(i)]
    # A few deliberately broken traces exercise the diagnostic path.
    for index in (16, 72, 143, 202):
        tid = request(index)[0].trace
        records = [s for s in records if not (s.trace == tid and s.service == "inventory")]
    return records


def seed(store: Store):
    if not store.info("demo")["count"]:
        store.ingest("demo", fixtures())


def export_example(index: int = COUNT - 1):
    """An OTLP/HTTP JSON fixture for testing an SDK-less local integration."""
    return export_wire(request(index))


def export_wire(records: list[Span]):
    services = defaultdict(list)

    def pair(k, v):
        kind = {int: "intValue", str: "stringValue", bool: "boolValue", float: "doubleValue"}[type(v)]
        return {"key": k, "value": {kind: str(v) if type(v) is int else v}}

    for s in sorted(records, key=lambda s: (s.service, s.version, s.start, s.sid)):
        services[(s.service, s.version)].append(
            {
                "traceId": s.trace,
                "spanId": s.sid,
                "parentSpanId": s.parent,
                "startTimeUnixNano": str(s.start),
                "endTimeUnixNano": str(s.end),
                "name": s.name,
                "kind": s.kind,
                "status": {"code": s.status},
                "attributes": [pair(k, v) for k, v in sorted(s.attrs.items())],
                "events": [{"timeUnixNano": str(e["time"]), "name": e["name"]} for e in s.events],
                "links": [{"traceId": e["trace"], "spanId": e["sid"]} for e in s.links],
            }
        )
    return {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [pair("service.name", service), pair("service.version", version)]
                },
                "scopeSpans": [{"scope": {"name": "spanlume.export"}, "spans": rows}],
            }
            for (service, version), rows in services.items()
        ]
    }
