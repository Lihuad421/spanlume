"""Compare the bounded search with a deliberately slow 101-point oracle."""

from __future__ import annotations

from dataclasses import replace

import pytest

from spanlume.budget import frontier
from spanlume.demo import request
from spanlume.model import Span
from spanlume.replay import Trace, percentile


def example(n: int, service="db", duration=123) -> Trace:
    return Trace([Span(f"{n:032x}", "1" * 16, "", service, "read", 0, duration * 1000)])


def test_boundary_and_predecessor_use_integer_nanoseconds():
    report = frontier([example(1)], {"db": 51}, "db", 60)
    best = report["policies"]["compact"]
    assert best["minimum"] == 52
    assert best["at"] == 59.04
    assert best["previous"] == 60.27
    assert best["floor"] == 0
    assert best["curve"] == sorted(best["curve"], key=lambda p: p["percent"])
    assert any(x["percent"] == 51 for x in best["curve"])


def test_service_absence_keeps_unaffected_tail_in_denominator():
    rows = [example(i) for i in range(1, 17)] + [example(i, "other", 340) for i in range(17, 21)]
    report = frontier(rows, {"db": 50}, "db", 300)
    assert report["eligible"] == 20 and report["affected"] == 16
    assert report["policies"]["compact"]["minimum"] is None
    assert report["policies"]["compact"]["floor"] == 340
    assert frontier(rows, {"db": 0}, "db", 340)["policies"]["compact"]["minimum"] == 0


def test_exclusions_and_empty_summary():
    item = example(1).root
    orphan = Trace([replace(item, parent="2" * 16)])
    empty = frontier([orphan], {"db": 40}, "db", 80)
    assert not empty["eligible"] and not empty["policies"]
    assert frontier([orphan, example(2)], {"db": 40}, "db", 80)["eligible"] == 1
    with pytest.raises(ValueError, match="service"):
        frontier([example(2)], {}, "db", 50)


@pytest.mark.parametrize("focus", ["ledger-db", "checkout-api", "payments"])
def test_search_agrees_with_all_integer_trials_across_path_changes(focus):
    traces = [Trace(request(i)) for i in range(200, 240)]
    valid = [t for t in traces if t.eligible]
    model = {"pricing": 25, "payments": 41, focus: 47}
    for policy in ("compact", "pinned"):
        results = [
            percentile([t.replay({**model, focus: p}, policy).total for t in valid], 0.95)
            for p in range(101)
        ]
        assert results == sorted(results, reverse=True)
        goal = (results[0] + results[-1]) // 2000
        answer = frontier(traces, model, focus, goal)["policies"][policy]
        assert answer["minimum"] == next((p for p, q in enumerate(results) if q <= goal * 1000), None)
        for point in answer["curve"]:
            assert point["p95"] == results[point["percent"]] / 1000
    assert model[focus] == 47
