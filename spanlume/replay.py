"""Interval algebra for a trace with unknown sibling dependencies.

The model is a sensitivity analysis, not a scheduler. Children are assumed to
block their parent. The release offset of a branch in an overlapping wave is
observed, not inferred. The two policies disagree only on when waves may move.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from math import ceil
from typing import Literal

from .model import MAX_ELAPSED, MAX_SPANS, Span

Policy = Literal["compact", "pinned"]
MAX_DEPTH = 80


@dataclass(frozen=True, slots=True)
class Wave:
    start: int
    end: int
    branches: tuple[str, ...]
    winner: str


@dataclass(frozen=True, slots=True)
class Timing:
    start: int
    duration: int
    own: int


@dataclass(slots=True)
class Replay:
    total: int
    times: dict[str, Timing]
    critical: set[str]
    release: int


def percentile(values: list[int], q: float) -> int:
    if not 0 < q <= 1 or not values:
        raise ValueError("Nonempty values and 0 < q <= 1 required")
    return sorted(values)[ceil(q * len(values)) - 1]


def waves(children: list[Span]) -> list[Wave]:
    """Connected components of intersecting half-open child intervals."""
    result = []
    batch = []
    finish = -1

    def close():
        winner = min(batch, key=lambda s: (-s.end, s.start, s.sid))
        return Wave(batch[0].start, winner.end, tuple(b.sid for b in batch), winner.sid)

    for child in sorted(children, key=lambda s: (s.start, -s.end, s.sid)):
        if batch and child.start >= finish:
            result.append(close())
            batch = []
        batch.append(child)
        finish = max(finish, child.end)
    if batch:
        result.append(close())
    return result


class Trace:
    def __init__(self, spans: list[Span]):
        if not 1 <= len(spans) <= MAX_SPANS:
            raise ValueError("Trace size is out of bounds")
        self.by = {s.sid: s for s in spans}
        self.id = spans[0].trace
        if len(self.by) != len(spans) or any(s.trace != self.id for s in spans):
            raise ValueError("A trace requires unique spans sharing a trace ID")
        self.origin = min(s.start for s in spans)
        self.elapsed = max(s.end for s in spans) - self.origin
        self.flags = set()
        self.children = defaultdict(list)
        roots = []
        detached = []
        ordered = sorted(spans, key=lambda s: (s.start, -s.duration, s.sid))
        for s in ordered:
            if not s.parent:
                roots.append(s)
            elif s.parent not in self.by:
                self.flags.add("orphan")
                detached.append(s)
            else:
                self.children[s.parent].append(s)
                parent = self.by[s.parent]
                if s.start < parent.start or s.end > parent.end:
                    self.flags.add("outside_parent")
                if s.kind == 5 or parent.kind == 4:
                    self.flags.add("async_edge")
        if len(roots) != 1:
            self.flags.add("roots")
        if not self.elapsed or self.elapsed > MAX_ELAPSED:
            self.flags.add("duration")
        self.root = (roots or detached or ordered)[0]
        self.order = []
        self.depth = {}

        # Visit iteratively. Keep malformed traces navigable without recursion
        # on potentially cyclic parent chains.
        def visit(node):
            stack = [(node, 0)]
            while stack:
                s, level = stack.pop()
                if s.sid in self.depth:
                    self.flags.add("cycle")
                    continue
                if level > MAX_DEPTH:
                    self.flags.add("depth")
                self.depth[s.sid] = level
                self.order.append(s.sid)
                stack.extend((child, level + 1) for child in reversed(self.children[s.sid]))

        for root in roots + detached:
            visit(root)
        for s in ordered:
            if s.sid not in self.depth:
                self.flags.add("cycle")
                visit(s)
        self.groups = {sid: waves(self.children[sid]) for sid in self.order}
        self.own = {
            sid: max(0, self.by[sid].duration - sum(w.end - w.start for w in items))
            for sid, items in self.groups.items()
        }
        self.services = sorted({s.service for s in spans})
        self.error_count = sum(s.status == 2 for s in spans)

    @property
    def eligible(self):
        return not self.flags

    def summary(self):
        return {
            "trace": self.id,
            "start": self.origin // 1_000_000,
            "duration": self.elapsed / 1000,
            "name": self.root.name,
            "service": self.root.service,
            "version": self.root.version,
            "count": len(self.order),
            "services": self.services,
            "flags": sorted(self.flags),
            "errors": self.error_count,
            "failed": self.root.status == 2,
            "eligible": self.eligible,
        }

    def replay(self, targets: dict[str, int], policy: Policy = "compact") -> Replay:
        if not self.eligible:
            raise ValueError("Replay requires a single nested synchronous tree")
        if policy not in {"compact", "pinned"}:
            raise ValueError("Unsupported policy")
        if any(type(v) is not int or not 0 <= v <= 100 for v in targets.values()):
            raise ValueError("Expected integer reduction percentages")
        durations = {}
        offsets = {}
        work = {}
        winners = {}
        for sid in reversed(self.order):
            s = self.by[sid]
            ratio = 100 - targets.get(s.service, 0)
            wall = 0
            cursor = s.start
            own = 0
            joined = []
            for wave in self.groups[sid]:
                gap = (wave.start - cursor) * ratio // 100
                own += gap
                # The pinned model cannot move an observed wave earlier,
                # even if some preceding local processing is removed.
                wall += gap
                if policy == "pinned":
                    wall = max(wall, wave.start - s.start)
                for branch in wave.branches:
                    offsets[branch] = wall + (self.by[branch].start - wave.start)
                winner = min(wave.branches, key=lambda i: (-offsets[i] - durations[i], offsets[i], i))
                joined.append(winner)
                wall = offsets[winner] + durations[winner]
                cursor = wave.end
            tail = (s.end - cursor) * ratio // 100
            work[sid] = own + tail
            durations[sid] = wall + tail
            winners[sid] = joined

        times = {}
        critical = {self.root.sid}
        charged = 0
        for sid in self.order:
            span = self.by[sid]
            start = times[span.parent].start + offsets[sid] if span.parent else 0
            times[sid] = Timing(start, durations[sid], work[sid])
            if sid in critical:
                critical.update(winners[sid])
                charged += work[sid]
        total = durations[self.root.sid]
        return Replay(total, times, critical, total - charged)

    def document(self, targets: dict[str, int] | None = None, policy: Policy = "compact"):
        baseline = self.replay({}) if self.eligible else None
        projected = self.replay(targets or {}, policy) if self.eligible else None
        output = []
        for sid in self.order:
            s = self.by[sid]
            item = {
                **s.public(self.origin),
                "depth": self.depth[sid],
                "self": self.own[sid] / 1000 if self.eligible else None,
                "critical": bool(baseline and sid in baseline.critical),
                "next": None,
                "overlap": sum(len(w.branches) > 1 for w in self.groups[sid]),
            }
            if projected:
                t = projected.times[sid]
                item["next"] = {
                    "start": t.start / 1000,
                    "duration": t.duration / 1000,
                    "self": t.own / 1000,
                    "critical": sid in projected.critical,
                }
            output.append(item)
        return {
            **self.summary(),
            "spans": output,
            "policy": policy,
            "targets": targets or {},
            "unattributed": baseline.release / 1000 if baseline else None,
            "projected": projected.total / 1000 if projected else None,
            "newRelease": projected.release / 1000 if projected else None,
        }


def distribution(durations: list[int]):
    if not durations:
        return None
    return {
        k: percentile(durations, q) / 1000 for k, q in (("p50", 0.50), ("p95", 0.95), ("p99", 0.99))
    }


def cohort(traces: list[Trace], targets: dict[str, int], slo_us: int):
    """Replay everyone before taking percentiles. The p95 trace may change."""
    original = []
    compact = []
    pinned = []
    rows = []
    excluded = Counter()
    for t in traces:
        if not t.eligible:
            excluded.update(t.flags)
            continue
        original.append(t.elapsed)
        fast = t.replay(targets, "compact").total
        fixed = t.replay(targets, "pinned").total
        compact.append(fast)
        pinned.append(fixed)
        rows.append(
            {
                "trace": t.id,
                "name": t.root.name,
                "start": t.origin // 1_000_000,
                "original": t.elapsed / 1000,
                "compact": fast / 1000,
                "pinned": fixed / 1000,
                "version": t.root.version,
                "errors": t.error_count,
            }
        )

    def summarize(items):
        return {"quantiles": distribution(items), "misses": sum(n > slo_us * 1000 for n in items)}

    return {
        "sample": len(traces),
        "eligible": len(original),
        "excluded": dict(excluded),
        "slo": slo_us,
        "summary": {
            "original": summarize(original),
            "compact": summarize(compact),
            "pinned": summarize(pinned),
        },
        "rows": rows,
    }
