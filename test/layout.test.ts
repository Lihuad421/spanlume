import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, connector, treeRows, windowFor, zoomRange, placement } from '../web/layout';
import {
  time,
  baseline,
  csv,
  parameters,
  empty,
  reduction,
  type Service,
  type Span,
} from '../web/schema';
const service = (service: string) =>
  ({ service, traces: 1, outgoing: 0, critical: 0, p95: 20, errors: 0, calls: 1 }) satisfies Service;
const edge = (from: string, to: string) => ({ from, to, calls: 1, p95: 22, errors: 0 });
test('cycles get one rank, downstream nodes advance, disconnected services are retained', () => {
  const nodes = ['a', 'b', 'c', 'd', 'x'].map(service),
    edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'b'), edge('c', 'd'), edge('a', 'd')];
  const graph = layout(nodes, edges);
  const col = (k: string) => graph.vertices.find((v) => v.service === k)!.column;
  assert.equal(col('a'), 0);
  assert.equal(col('b'), col('c'));
  assert.equal(col('d'), 2);
  assert.equal(graph.vertices.length, 5);
  assert.deepEqual(layout(nodes.reverse(), edges.reverse()).vertices, graph.vertices);
  for (const [i, e] of graph.edges.entries()) {
    const a = graph.vertices.find((n) => n.service === e.from)!,
      b = graph.vertices.find((n) => n.service === e.to)!;
    assert(!connector(a, b, graph.height, i).includes('NaN'));
  }
});
test('windowing clamps out of range gestures and preserves the zoom anchor', () => {
  const range = windowFor(40, 20, 99);
  assert.deepEqual(range, { start: 20, end: 40 });
  assert.deepEqual(zoomRange(range, 2, 0.25, 99), { start: 22.5, end: 32.5 });
  assert.deepEqual(zoomRange(range, 0.01, 0, 99), { start: 0, end: 99 });
  assert.deepEqual(placement(10, 25, range), { left: 0, width: 25, truncated: true });
  assert.equal(placement(0, 2, range), null);
  assert.equal(windowFor(99, 99, 100).end - windowFor(99, 99, 100).start, 0.5);
});
test('tree filtering can find a span hidden by a collapsed ancestor', () => {
  const nodes = [0, 1, 2, 1, 2].map(
    (depth, i) => ({ depth, name: 'call' + i, sid: String(i), service: 'svc', critical: i < 3 }) as Span,
  );
  assert.equal(treeRows(nodes, new Set(['1']), '', false).length, 4);
  assert.equal(treeRows(nodes, new Set(['0']), 'call4', false)[0].sid, '4');
  assert.equal(treeRows(nodes, new Set(), ' ', true).length, 3);
});
test('literal service names survive filter serialization and model lookup', () => {
  assert.equal(
    parameters('demo', { ...empty, q: 'all', service: 'all', operation: 'all', release: 'all' }),
    '?space=demo&q=all&service=all&operation=all&release=all',
  );
  assert.equal(reduction({}, 'toString'), 50);
  assert.equal(reduction({}, '__proto__'), 50);
  assert.equal(reduction({ ['__proto__']: 0 }, '__proto__'), 0);
});
test('query and export respect units and external input', () => {
  assert.equal(time(0), '0 ms');
  assert.equal(time(749000), '749 ms');
  assert.equal(time(0.052), '52 ns');
  assert.equal(time(null), '—');
  assert.equal(baseline('local').slo, 600_000);
  assert.equal(
    parameters('local', { ...empty, q: 'ab&c', minimum: 5000 }),
    '?space=local&q=ab%26c&minimum=5000',
  );
  assert.equal(csv([['=sum(A1)', 42, '"a"']]), '\ufeff"\'=sum(A1)","42","""a"""');
});
