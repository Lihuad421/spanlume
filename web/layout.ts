import { clamp, type Service, type Edge, type Span } from './schema';

export type Interval = { start: number; end: number };
export function windowFor(start: number, end: number, total: number): Interval {
  const left = clamp(Math.min(start, end), 0, total);
  const right = clamp(Math.max(start, end), 0, total);
  const minimum = total / 200;
  if (right - left >= minimum) return { start: left, end: right };
  const a = clamp((left + right - minimum) / 2, 0, total - minimum);
  return { start: a, end: a + minimum };
}
export function zoomRange(range: Interval, scale: number, at: number, total: number) {
  const size = range.end - range.start,
    center = range.start + at * size;
  const limit = clamp(size / scale, total / 200, total);
  const left = clamp(center - limit * at, 0, total - limit);
  return { start: left, end: left + limit };
}
export function placement(start: number, end: number, view: Interval) {
  const width = view.end - view.start;
  if (width <= 0 || end < view.start || start > view.end) return null;
  const left = clamp((start - view.start) / width, 0, 1);
  const right = clamp((end - view.start) / width, 0, 1);
  return {
    left: left * 100,
    width: (right - left) * 100,
    truncated: start < view.start || end > view.end,
  };
}
export function treeRows(spans: Span[], folded: Set<string>, text: string, critical: boolean) {
  const q = text.trim().toLowerCase();
  let skip = Infinity;
  const entries: Span[] = [];
  for (const s of spans) {
    if (skip < s.depth && !q) continue;
    skip = folded.has(s.sid) ? s.depth : Infinity;
    if (critical && !s.critical) continue;
    if (!q || [s.name, s.service, s.sid].some((name) => name.toLowerCase().includes(q))) entries.push(s);
  }
  return entries;
}

export type Vertex = { service: string; x: number; y: number; column: number; component: number };
type Adj = Map<string, string[]>;
function adjacency(vertices: string[], edges: Edge[], reverse: boolean): Adj {
  const lists: Adj = new Map(vertices.map((name) => [name, []]));
  for (const edge of edges)
    lists.get(reverse ? edge.to : edge.from)?.push(reverse ? edge.from : edge.to);
  for (const list of lists.values()) list.sort();
  return lists;
}

/** Group mutually reachable services so a cyclic call graph still has ranks. */
function components(names: string[], forward: Adj, back: Adj) {
  const seen = new Set<string>(),
    finish: string[] = [];
  for (const source of names) {
    if (seen.has(source)) continue;
    const work: [string, boolean][] = [[source, false]];
    while (work.length) {
      const [name, done] = work.pop()!;
      if (done) {
        finish.push(name);
        continue;
      }
      if (seen.has(name)) continue;
      seen.add(name);
      work.push([name, true]);
      for (const dest of forward.get(name)!) if (!seen.has(dest)) work.push([dest, false]);
    }
  }
  const group = new Map<string, number>();
  let count = 0;
  for (const entry of finish.reverse()) {
    if (group.has(entry)) continue;
    const q = [entry];
    while (q.length) {
      const n = q.pop()!;
      if (group.has(n)) continue;
      group.set(n, count);
      for (const v of back.get(n)!) if (!group.has(v)) q.push(v);
    }
    count++;
  }
  return { group, count };
}
export function layout(nodes: Service[], connections: Edge[]) {
  const names = nodes.map((n) => n.service).sort();
  const allowed = new Set(names);
  const edges = connections.filter((e) => e.from !== e.to && allowed.has(e.from) && allowed.has(e.to));
  const next = adjacency(names, edges, false),
    previous = adjacency(names, edges, true);
  const { group, count } = components(names, next, previous);
  const ranks = Array<number>(count).fill(0);
  // The second DFS produces components in dependency order.
  for (let index = 0; index < count; index++) {
    for (const edge of edges) {
      const to = group.get(edge.to)!;
      if (group.get(edge.from) === index && to !== index)
        ranks[to] = Math.max(ranks[to], ranks[index] + 1);
    }
  }
  const rank = (name: string) => ranks[group.get(name)!];
  const levels = Array.from({ length: Math.max(0, ...ranks) + 1 }, () => [] as string[]);
  for (const name of names) levels[rank(name)].push(name);
  // Four median sweeps reduce edge crossings. A lexical tie-break keeps the map
  // still when only the service metrics change.
  const position = new Map<string, number>();
  function positions(layer: string[]) {
    layer.forEach((n, i) => position.set(n, (i + 0.5) / layer.length));
  }
  levels.forEach(positions);
  for (let pass = 0; pass < 4; pass++) {
    const left = pass % 2 === 0,
      neighbors = left ? previous : next;
    for (const layer of left ? levels : [...levels].reverse()) {
      function median(name: string) {
        const where = neighbors
          .get(name)!
          .filter((n) => rank(n) !== rank(name))
          .map((n) => position.get(n)!)
          .sort((a, b) => a - b);
        return where.length
          ? (where[Math.floor(where.length / 2)] + where[Math.floor((where.length - 1) / 2)]) / 2
          : position.get(name)!;
      }
      layer.sort((a, b) => median(a) - median(b) || a.localeCompare(b, 'en'));
      positions(layer);
    }
  }
  const height = Math.max(385, Math.max(...levels.map((l) => l.length)) * 103 + 44);
  const width = Math.max(390, levels.length * 192 + 18);
  const vertices: Vertex[] = levels.flatMap((layer, i) =>
    layer.map((service) => ({
      service,
      x: 96 + (i * (width - 192)) / Math.max(1, levels.length - 1),
      y: position.get(service)! * (height - 32) + 16,
      column: i,
      component: group.get(service)!,
    })),
  );
  return { vertices, width, height, edges };
}
export function connector(a: Vertex, b: Vertex, height: number, index: number) {
  if (a.column === b.column) {
    const sign = a.y < b.y ? 1 : -1,
      from = a.x + sign * 50;
    return `M${from} ${a.y + sign * 31} C${a.x + sign * 113} ${a.y + sign * 48},${a.x + sign * 113} ${b.y - sign * 48},${from} ${b.y - sign * 31}`;
  }
  const start = a.x + 72,
    end = b.x - 72,
    run = end - start;
  if (b.column - a.column > 1) {
    // Route long edges around unrelated intermediate service cards.
    const y = a.y + b.y > height ? height - 12 - (index % 3) * 5 : 12 + (index % 3) * 5;
    return `M${start} ${a.y} C${start + 40} ${a.y},${start + 14} ${y},${start + 48} ${y} H${end - 48} C${end - 14} ${y},${end - 36} ${b.y},${end} ${b.y}`;
  }
  return `M${start} ${a.y} C${start + run * 0.53} ${a.y},${end - run * 0.53} ${b.y},${end} ${b.y}`;
}
