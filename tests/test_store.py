from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest

from spanlume.demo import fixtures, request, seed
from spanlume.insights import overview
from spanlume.replay import cohort
from spanlume.store import Changed, Filter, Store


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path / "data.sqlite")


def test_late_parent_makes_trace_replayable(store):
    records = request(239)
    root = records[-1]
    children = records[:-1]
    assert store.ingest("local", children).inserted == 14
    assert "orphan" in store.get("local", root.trace).flags
    store.ingest("local", [root])
    assert store.get("local", root.trace).eligible
    assert store.info("local")["eligible"] == 1
    assert store.info("demo")["count"] == 0


def test_retries_and_identity_conflicts_are_counted_separately(store):
    s = request(240)[0]
    receipt = store.ingest("local", [s, s, replace(s, end=s.end + 1)], 2)
    assert (receipt.inserted, receipt.duplicates, receipt.rejected) == (1, 1, 3)
    assert store.get("local", s.trace).by[s.sid] == s
    store.ingest("local", [s])
    assert store.info("local")["duplicates"] == 2
    assert store.revision("local") == 2


def test_transaction_failure_rolls_back_span_and_summary(store, monkeypatch):
    def fail(*_):
        raise RuntimeError("simulated disk failure")

    monkeypatch.setattr("spanlume.store.write_trace", fail)
    with pytest.raises(RuntimeError):
        store.ingest("local", request(19))
    assert store.info("local")["count"] == 0
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM spans").fetchone()[0] == 0


def test_parallel_retries_are_idempotent(store):
    events = request(239)
    with ThreadPoolExecutor(8) as pool:
        receipts = list(pool.map(lambda _i: store.ingest("local", events), range(15)))
    assert sum(r.inserted for r in receipts) == len(events)
    assert sum(r.duplicates for r in receipts) == 14 * len(events)
    assert store.info("local")["count"] == 1
    assert Store(store.path).info("local") == store.info("local")


def test_history_compare_and_swap_rejects_the_losing_editor(store):
    records = request(21)
    store.ingest("local", records)
    tid = records[0].trace
    note = store.note("local", tid, {"title": "A", "sid": records[0].sid})

    def edit(name):
        try:
            return store.note("local", tid, {"title": name}, note["id"], 1)
        except Changed as exc:
            return exc.latest

    with ThreadPoolExecutor(2) as pool:
        result = list(pool.map(edit, ["B", "C"]))
    assert result.count(2) == 1
    assert [n["revision"] for n in store.notes("local", note["id"])] == [2, 1]
    assert len(store.notes("local")) == 1
    assert store.notes("demo") == []
    with pytest.raises(KeyError):
        store.note("local", tid, {"sid": "f" * 16})


def test_sampling_and_filtering_are_consistent(store):
    seed(store)
    seed(store)
    info = store.info("demo")
    assert info["count"] == 240 and info["inserted"] == 2850
    assert info["eligible"] == 236 and info["duplicates"] == 0
    complete = store.sample(Filter("demo"))
    report = overview(complete)
    assert report["durations"]["p95"] == 602000
    assert report["failed"] == 6 and report["errorTraces"] == 20
    assert report["wall"] == sum(s["critical"] for s in report["services"]) + report["release"]
    comparison = cohort(complete.traces, {"ledger-db": 50}, 600000)
    assert comparison["summary"]["compact"]["quantiles"]["p95"] == 483000
    assert comparison["summary"]["pinned"]["quantiles"]["p95"] == 578000
    for f in [
        Filter("demo", outcome="invalid"),
        Filter("demo", service="redis"),
        Filter("demo", minimum=590000),
        Filter("demo", query="LoCK"),
        Filter("demo", release="v1.9.0", operation="POST /v1/checkout"),
    ]:
        rows = store.browse(f, limit=500)
        assert rows["matched"] > 0
        assert [s["trace"] for s in rows["rows"]] == [t.id for t in store.sample(f).traces]
    assert store.browse(Filter("demo", query="%"))["matched"] == 0
    assert store.browse(Filter("demo", outcome="invalid"))["matched"] == 4
    a = store.browse(Filter("demo"), "slow", 10)
    b = store.browse(Filter("demo"), "slow", 10, 10)
    assert not {r["trace"] for r in a["rows"]}.intersection(r["trace"] for r in b["rows"])


def test_sample_cap_is_explicit_and_keeps_whole_traces(store, monkeypatch):
    store.ingest("local", fixtures())
    monkeypatch.setattr("spanlume.store.SAMPLE_SPANS", 16)
    subset = store.sample(Filter("local"))
    assert subset.matched == 240 and len(subset.traces) == 1
    assert len(subset.traces[0].by) == 15
