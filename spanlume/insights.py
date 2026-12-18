"""Aggregate observed calls separately from the replay cohort."""

from __future__ import annotations

from collections import Counter, defaultdict

from .replay import distribution, percentile
from .store import Sample


def overview(sample: Sample):
    services = defaultdict(list)
    deployments = defaultdict(list)
    edges = defaultdict(list)
    service_traces = defaultdict(set)
    critical = Counter()
    calls = Counter()
    issues = Counter()
    points = []
    elapsed = []
    budget = 0
    release = 0
    for trace in sample.traces:
        if trace.eligible:
            timing = trace.replay({})
            budget += trace.elapsed
            release += timing.release
            for sid in timing.critical:
                critical[trace.by[sid].service] += trace.own[sid]
        issues.update(trace.flags)
        elapsed.append(trace.elapsed)
        deployments[trace.root.version].append(trace)
        points.append(
            {
                "trace": trace.id,
                "start": trace.origin // 1_000_000,
                "duration": trace.elapsed / 1000,
                "errors": trace.error_count,
                "eligible": trace.eligible,
                "version": trace.root.version,
                "name": trace.root.name,
            }
        )
        for s in trace.by.values():
            services[s.service].append(s)
            service_traces[s.service].add(trace.id)
            parent = trace.by.get(s.parent)
            if parent and parent.service != s.service:
                edges[(parent.service, s.service)].append(s)
                calls[parent.service] += 1

    def rates(spans):
        return {
            "calls": len(spans),
            "errors": sum(s.status == 2 for s in spans),
            "p95": percentile([s.duration for s in spans], 0.95) / 1000,
        }

    nodes = [
        {
            "service": service,
            "traces": len(service_traces[service]),
            "outgoing": calls[service],
            "critical": critical[service] / 1000,
            **rates(spans),
        }
        for service, spans in services.items()
    ]
    versions = [
        {
            "release": version,
            "count": len(group),
            "errors": sum(t.error_count > 0 for t in group),
            "quantiles": distribution([t.elapsed for t in group]),
        }
        for version, group in sorted(deployments.items())
    ]
    return {
        "matched": sample.matched,
        "revision": sample.revision,
        "sample": len(elapsed),
        "points": points,
        "versions": versions,
        "durations": distribution(elapsed),
        "flags": dict(issues),
        "eligible": sum(t.eligible for t in sample.traces),
        "errorTraces": sum(t.error_count > 0 for t in sample.traces),
        "failed": sum(t.root.status == 2 for t in sample.traces),
        "services": sorted(nodes, key=lambda d: (-d["critical"], -d["calls"], d["service"])),
        "edges": [{"from": a, "to": b, **rates(spans)} for (a, b), spans in sorted(edges.items())],
        "wall": budget / 1000,
        "release": release / 1000,
    }
