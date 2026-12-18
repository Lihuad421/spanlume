"""Invert a latency target on a fixed cohort without assuming a linear speedup."""

from __future__ import annotations

from .replay import Policy, Trace, percentile


def frontier(
    traces: list[Trace],
    targets: dict[str, int],
    focus: str,
    slo_us: int,
) -> dict:
    """Smallest whole percentage whose recomputed p95 meets the target.

    Topology and overlap groups stay fixed. Increasing one reduction can only
    shrink gaps and branch durations. Addition and max preserve this order,
    including at ties where the critical branch changes. So does an order
    statistic over the same set of traces. This is what permits binary search.
    """
    if focus not in targets:
        raise ValueError("Choose a service from the current model")
    eligible = [t for t in traces if t.eligible]
    affected = [t for t in eligible if focus in t.services]
    invariant = [t for t in eligible if focus not in t.services]
    result = {
        "eligible": len(eligible),
        "affected": len(affected),
        "sample": len(traces),
        "focus": focus,
        "slo": slo_us,
        "policies": {},
    }
    if not eligible:
        return result

    def solve(policy: Policy):
        # Traces without this service still participate in every percentile.
        fixed = [t.replay(targets, policy).total for t in invariant]
        cache: dict[int, int] = {}

        def p95(percent: int) -> int:
            if percent not in cache:
                trial = {**targets, focus: percent}
                values = [t.replay(trial, policy).total for t in affected]
                cache[percent] = percentile(fixed + values, 0.95)
            return cache[percent]

        limit = slo_us * 1000
        if p95(0) <= limit:
            threshold = 0
        elif p95(100) > limit:
            threshold = None
        else:
            left, right = 0, 100
            while right - left > 1:
                mid = (left + right) // 2
                if p95(mid) > limit:
                    left = mid
                else:
                    right = mid
            threshold = right

        # Always return the adjacent failed point as a compact certificate for
        # the integer threshold. A coarse curve alone can miss a sharp corner.
        steps = {*range(0, 101, 10), targets[focus]}
        if threshold is not None:
            steps.add(threshold)
            if threshold:
                steps.add(threshold - 1)
        return {
            "minimum": threshold,
            "at": p95(threshold) / 1000 if threshold is not None else None,
            "previous": p95(threshold - 1) / 1000 if threshold else None,
            "floor": p95(100) / 1000,
            "curve": [{"percent": p, "p95": p95(p) / 1000} for p in sorted(steps)],
        }

    result["policies"] = {p: solve(p) for p in ("compact", "pinned")}
    return result
