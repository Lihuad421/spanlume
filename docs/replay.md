# Interval replay and target inversion

## A worked join

A parent runs from 0 to 100 ms. Service A is active on [5,80) and B on [12,65). Their union covers 75 ms. The parent has 25 ms of exclusive gaps, although adding the two children would already exceed 100 ms.

| Stage | Observed | A reduced by 50% |
| --- | ---: | ---: |
| Start of wave | 5 | 5 |
| A completes | 80 | 42.5 |
| B completes | 65 | 65 |
| Wave joins | 80 | 65 |
| Parent completes after its 20 ms tail | 100 | 85 |

B becomes decisive. Its 7 ms delay from the start of the wave remains unassigned to a service. Charging that delay to B would overstate the benefit of speeding up B. The example has a [regression test](../tests/test_replay.py).

## What the model preserves

For a single rooted tree each direct child interval must be contained in its parent. Sort children by start time. Merge transitively overlapping intervals into waves, with touching half-open intervals in separate waves. Every child retains its offset within its original wave. For each uncovered gap of length `g` in a service with a reduction of `p` percent, the new gap is `floor(g × (100 − p) / 100)` nanoseconds.

The bottom-up pass starts at zero in each parent. For each wave:

1. Advance by the scaled gap since the previous observed wave ended.
2. Under **pinned**, take the maximum of that cursor and the original wave start within this parent. Under **compact**, keep the cursor.
3. Schedule every child at that cursor plus its observed wave offset. Advance to the maximum of the new child finish times. At a tie, prefer earlier starts and then lexical span ID.
4. Add the scaled tail after the last wave.

The top-down pass collects absolute offsets relative to the root. Following one last-finishing child in each wave identifies a critical branch set. Along that set, the difference between root wall time and the sum of the selected exclusive gaps is reported separately. It includes release offsets and, with pinned starts, waiting.

A trace can be visible but ineligible. Missing parents, invalid root counts, cycles, out-of-parent times, flagged message edges, excessive depth (over 80), zero wall time and spans of observation beyond 24 hours prevent simulation. An error status by itself does not. Span links are informational. The scheduler assumes synchronous parent waits even when the instrumentation misses a dependency. Clocks, missing spans, load-dependent queues, cache changes, retries introduced by a change and cross-request contention all need independent evidence.

## Inverse problem

For a fixed cohort of `n` valid traces, sort simulated durations separately for each policy and each service reduction. Use the one-based rank `ceil(0.95 × n)`. For an unchanged overlap graph, scaling down an exclusive gap cannot increase it. Addition and maximum preserve monotonicity from the leaves through each join. A fixed order statistic of non-increasing sequences is also non-increasing, even when a different trace takes rank 95. Binary search over integers 0 through 100 is therefore sufficient. The API returns the previous failing point, the first passing point, and the floor at 100%. When no point passes, the minimum is null.

All unaffected requests stay in the denominator. Other services retain their chosen reductions. The chart interpolates between evaluated points and includes the exact boundary samples. In the absence of eligible traces there is no estimate. A minimum of zero indicates that the chosen policy already meets the target at zero improvement of the focus service.

## HTTP contract

The local server prints its address. All query routes accept `space=demo` or `space=local`. Intake always targets `local`. Durations, relative offsets, the minimum duration filter and the SLO use **microseconds** in the analysis API. Absolute start and filter times use UTC Unix **milliseconds**. Storage and OTLP use **nanoseconds**. JSON output of relative microseconds may have a fractional part.

| Route | Purpose |
| --- | --- |
| `POST /v1/traces` | Read a bounded OTLP export. Inspect `X-Spanlume-Inserted`, `X-Spanlume-Duplicates` and `X-Spanlume-Rejected`. Partial success includes the rejected count. |
| `GET /api/info` | Workspace revision, counts and up to 512 distinct options per filter. |
| `GET /api/traces` | Filter and page summaries with `q`, `service`, `operation`, `release`, `outcome`, `minimum`, `after` (inclusive) and `before` (exclusive). |
| `GET /api/trace/{tid}` | Waterfall data in traversal order plus eligibility issues. Append `/export` for normalized OTLP JSON. |
| `GET /api/overview` | Bounded sample and service graph. Service P95 uses span duration, edge P95 uses immediate cross-service child spans. |
| `POST /api/trace/{tid}/replay` | Apply one policy and return span-by-span positions. |
| `POST /api/replay` | Recompute both policies for a common eligible cohort. |
| `POST /api/budget` | Add a `focus` service present in `targets` to find a minimal integer reduction. |
| `POST /api/trace/{tid}/notes` | Create at revision 0 or append to `?note_id=…` with the expected head revision. HTTP 409 indicates a conflict. |
| `GET /api/notes` | Latest 200 notes or latest 100 revisions of one `note_id`. |
| `GET /api/events` | Event stream. The `revision` event carries only a revision number. |

Try the inverse problem with `POST /api/budget?space=demo` and an `application/json` body.

```json
{
  "targets": { "ledger-db": 50 },
  "focus": "ledger-db",
  "slo": 500000
}
```

The synthetic cohort contains 201 eligible requests that touch this service and 35 eligible requests that do not. The compact result is `minimum=43`, `previous=502340` and `at=499110`. With pinned starts, `minimum=null` and `floor=556000`. Run `python -m pytest tests/test_budget.py` to compare the search to enumeration.
