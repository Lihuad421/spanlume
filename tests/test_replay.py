"""Check the scheduler against independent interval and invariance properties."""

from __future__ import annotations

from dataclasses import replace

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from spanlume.demo import request
from spanlume.model import Span
from spanlume.replay import Trace, cohort, percentile, waves

TID = "a" * 32


def span(i, parent, start, end, service="checkout"):
    return Span(TID, f"{i:016x}", f"{parent:016x}" if parent else "", service, "rpc", start, end)


def test_wave_cutting_uses_transitive_overlap_and_half_open_boundaries():
    items = [span(2, 1, 10, 23), span(3, 1, 13, 21), span(4, 1, 22, 40), span(5, 1, 40, 52)]
    groups = waves(items[::-1])
    assert [(g.start, g.end, len(g.branches)) for g in groups] == [(10, 40, 3), (40, 52, 1)]
    assert groups[0].winner == items[2].sid


def test_only_the_last_finishing_branch_advances_the_join():
    t = Trace([span(1, None, 0, 100), span(2, 1, 5, 80, "A"), span(3, 1, 12, 65, "B")])
    assert t.own[t.root.sid] == 25
    assert t.replay({"B": 100}).total == 100
    next_run = t.replay({"A": 50})
    assert next_run.total == 85
    assert f"{3:016x}" in next_run.critical
    assert next_run.release == 7
    assert t.replay({"A": 100, "B": 100}).total == 32


def test_pinning_prevents_saved_time_from_moving_the_next_release():
    t = Trace([span(1, None, 0, 110), span(2, 1, 10, 50, "A"), span(3, 1, 70, 95, "B")])
    assert t.replay({"A": 75}, "compact").total == 80
    assert t.replay({"A": 75}, "pinned").total == 110
    assert t.replay({"B": 100}, "pinned").total == 85
    assert t.replay({"checkout": 100}, "compact").total == 65
    assert t.replay({"checkout": 100}, "pinned").total == 95


def test_same_service_nested_spans_are_never_charged_twice():
    t = Trace([span(1, None, 0, 160), span(2, 1, 12, 80), span(3, 2, 16, 60)])
    assert t.replay({"checkout": 50}).total == 80
    assert sum(t.own.values()) == 160


@pytest.mark.parametrize(
    ("records", "flag"),
    [
        ([span(1, 2, 0, 10), span(2, 1, 0, 10)], "cycle"),
        ([span(1, None, 0, 10), span(2, 3, 2, 3)], "orphan"),
        ([span(1, None, 0, 10), span(2, None, 1, 4)], "roots"),
        ([span(1, None, 0, 10), span(2, 1, 1, 17)], "outside_parent"),
        ([span(1, None, 0, 0)], "duration"),
        ([span(1, None, 0, 90), replace(span(2, 1, 2, 60), kind=5)], "async_edge"),
        ([span(i, i - 1, 0, 13) for i in range(1, 850)], "depth"),
    ],
)
def test_malformed_graphs_are_visible_but_do_not_simulate(records, flag):
    t = Trace(records)
    assert flag in t.flags
    assert t.document()["projected"] is None
    assert len(t.document()["spans"]) == len(records)
    with pytest.raises(ValueError):
        t.replay({})
    result = cohort([t], {}, 1)
    assert result["eligible"] == 0 and result["excluded"][flag] == 1


def test_reject_duplicate_ids_and_invalid_assumptions():
    s = span(1, None, 1, 10)
    with pytest.raises(ValueError):
        Trace([s, s])
    with pytest.raises(ValueError):
        Trace([s, replace(s, trace="b" * 32)])
    for v in [True, 1.2, 101, -1]:
        with pytest.raises(ValueError):
            Trace([s]).replay({"checkout": v})


def test_quantile_reorders_the_cohort_after_replay():
    # Optimizing the observed slowest request promotes a different tail request.
    fleet = [
        Trace([span(1, None, 0, 100000, "A")]),
        Trace([replace(span(2, None, 0, 94000, "B"), trace="b" * 32)]),
    ]
    summary = cohort(fleet, {"A": 80}, 95)["summary"]
    assert summary["original"]["quantiles"]["p95"] == 100
    assert summary["compact"]["quantiles"]["p95"] == 94
    assert summary["original"]["misses"] == 1 and summary["compact"]["misses"] == 0
    assert percentile(list(range(1, 21)), 0.95) == 19
    with pytest.raises(ValueError):
        percentile([], 1)


@st.composite
def trees(draw):
    n = draw(st.integers(1, 35))
    result = [span(1, None, 0, 120)]
    for i in range(2, n + 1):
        parent = draw(st.integers(1, i - 1))
        p = result[parent - 1]
        start = draw(st.integers(p.start, p.end))
        end = draw(st.integers(start, p.end))
        result.append(span(i, parent, start, end, draw(st.sampled_from(["A", "B", "checkout"]))))
    return result


@settings(max_examples=270, deadline=None)
@given(trees(), st.integers(0, 100), st.integers(0, 100))
def test_random_trees_preserve_accounting_and_monotonicity(nodes, sa, sb):
    t = Trace(nodes[::-1])
    original = t.replay({})
    compact = t.replay({"A": sa, "B": sb})
    pinned = t.replay({"A": sa, "B": sb}, "pinned")
    assert (
        t.replay({"A": 100, "B": sb}).total <= compact.total <= pinned.total <= original.total == 120
    )
    for s in nodes:
        # Brute-force unit slots, independent of interval sorting/merging.
        count = sum(
            not any(child.start <= i < child.end for child in t.children[s.sid])
            for i in range(s.start, s.end)
        )
        assert t.own[s.sid] == count
        assert original.times[s.sid].duration == s.duration
        assert original.times[s.sid].start == s.start
        for run in [original, compact, pinned]:
            item = run.times[s.sid]
            if s.parent:
                parent = run.times[s.parent]
                assert (
                    parent.start
                    <= item.start
                    <= item.start + item.duration
                    <= parent.start + parent.duration
                )
    for run in [original, compact, pinned]:
        assert run.release >= 0
        assert run.release + sum(run.times[i].own for i in run.critical) == run.total


def test_demo_branch_switch_is_reproducible():
    t = Trace(request(239))
    assert t.elapsed == 749_000_000
    assert t.replay({"ledger-db": 50}).total == 582_000_000
    assert t.replay({"ledger-db": 50}, "pinned").total == 721_500_000
    assert t.root.status != 2 and t.error_count == 1
