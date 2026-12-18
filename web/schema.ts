/** Wire timestamps are UTC milliseconds. Relative durations and offsets are microseconds. */
export type Space = 'demo' | 'local';
export type Policy = 'compact' | 'pinned';
export type Page = 'overview' | 'search' | 'detail' | 'topology' | 'replay' | 'notes' | 'ingest';
export type Query = {
  q: string;
  service: string;
  operation: string;
  release: string;
  outcome: 'all' | 'ok' | 'error' | 'invalid' | 'replay';
  minimum: number;
  after: number;
  before: number;
};
export const empty: Query = {
  q: '',
  service: '',
  operation: '',
  release: '',
  outcome: 'all',
  minimum: 0,
  after: 0,
  before: 0,
};
export type Info = {
  space: Space;
  version: string;
  revision: number;
  count: number;
  eligible: number;
  demo: boolean;
  batches: number;
  inserted: number;
  duplicates: number;
  rejected: number;
  last_write: number | null;
  start: number | null;
  end: number | null;
  services: string[];
  releases: string[];
  operations: string[];
  limits: { traces: number; spans: number; traceSize: number };
};
export type Point = {
  trace: string;
  start: number;
  duration: number;
  name: string;
  version: string;
  errors: number;
  eligible: boolean;
};
export type Row = Point & {
  service: string;
  count: number;
  services: string[];
  flags: string[];
  failed: boolean;
};
export type Listing = { matched: number; revision: number; rows: Row[] };
export type Span = {
  trace: string;
  sid: string;
  parent: string;
  service: string;
  name: string;
  version: string;
  start: number;
  end: number;
  status: 0 | 1 | 2;
  kind: string;
  depth: number;
  attrs: Record<string, number | string | boolean>;
  events: { name: string; offset: number }[];
  links: { sid: string; trace: string }[];
  self: number | null;
  critical: boolean;
  overlap: number;
  next: { start: number; duration: number; self: number; critical: boolean } | null;
};
export type Model = { targets: Record<string, number>; policy: Policy; slo: number };
export type Detail = Row & {
  spans: Span[];
  policy: Policy;
  targets: Record<string, number>;
  projected: number | null;
  unattributed: number | null;
  newRelease: number | null;
};
export type Quantiles = { p50: number; p95: number; p99: number };
export type Rates = { calls: number; errors: number; p95: number };
export type Service = Rates & { service: string; traces: number; outgoing: number; critical: number };
export type Edge = Rates & { from: string; to: string };
export type Overview = {
  matched: number;
  revision: number;
  sample: number;
  eligible: number;
  errorTraces: number;
  failed: number;
  points: Point[];
  versions: { release: string; count: number; errors: number; quantiles: Quantiles }[];
  durations: Quantiles | null;
  services: Service[];
  edges: Edge[];
  flags: Record<string, number>;
  wall: number;
  release: number;
};
export type ProjectionRow = Omit<Point, 'eligible' | 'duration'> & {
  original: number;
  compact: number;
  pinned: number;
};
export type Replay = {
  matched: number;
  revision: number;
  sample: number;
  eligible: number;
  slo: number;
  excluded: Record<string, number>;
  targets: Record<string, number>;
  summary: Record<Policy | 'original', { quantiles: Quantiles | null; misses: number }>;
  rows: ProjectionRow[];
};
export type Note = Model & {
  id: string;
  trace: string;
  sid: string;
  revision: number;
  updated: number;
  title: string;
  body: string;
  state: 'open' | 'verified' | 'closed';
};
export const issues: Record<string, string> = {
  orphan: '父调用缺失',
  outside_parent: '子调用越界',
  cycle: '父子循环',
  async_edge: '异步消息',
  roots: '根节点数量异常',
  duration: '时间范围异常',
  depth: '嵌套过深',
};
export function parameters(space: Space, filters?: Query): string {
  const p = new URLSearchParams({ space });
  for (const [key, value] of Object.entries(filters ?? {}))
    if (value && !(key === 'outcome' && value === 'all')) p.set(key, String(value));
  return '?' + p.toString();
}
/** Service names come from OTLP and may collide with Object keys. */
export function reduction(targets: Record<string, number>, service: string, fallback = 50) {
  return Object.hasOwn(targets, service) ? targets[service] : fallback;
}
export function baseline(space: Space): Model {
  return { targets: space === 'demo' ? { 'ledger-db': 50 } : {}, policy: 'compact', slo: 600_000 };
}
export function clamp(value: number, a: number, b: number) {
  return Math.max(a, Math.min(b, value));
}
export function num(v: number) {
  return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
}
export function time(us: number | null | undefined, precision = 1) {
  if (us == null || !Number.isFinite(us)) return '—';
  const day = 86_400_000_000;
  const [factor, unit] =
    Math.abs(us) >= day
      ? [day, 'd']
      : Math.abs(us) >= 60_000_000
        ? [60_000_000, 'min']
        : Math.abs(us) >= 1e6
          ? [1e6, 's']
          : Math.abs(us) >= 1000
            ? [1000, 'ms']
            : us === 0
              ? [1, 'ms']
              : Math.abs(us) < 1
                ? [0.001, 'ns']
                : [1, 'μs'];
  return (
    (+(us / factor).toFixed(precision)).toLocaleString('en-US', { maximumFractionDigits: precision }) +
    ' ' +
    unit
  );
}
export const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1) + '%' : '—');
export function stamp(ms: number, full = false) {
  const d = new Date(ms);
  const z = (n: number) => String(n).padStart(2, '0');
  return (
    (full ? `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ` : '') +
    [d.getHours(), d.getMinutes(), d.getSeconds()].map(z).join(':')
  );
}
export const short = (id: string) => id.slice(0, 8) + '…' + id.slice(-5);
export function selectSpan(d: Detail, sid: string) {
  return (
    d.spans.find((s) => s.sid === sid) ??
    d.spans.reduce((a, b) =>
      (b.critical ? (b.self ?? 0) : 0) > (a.critical ? (a.self ?? 0) : 0) ? b : a,
    )
  );
}
export function csv(data: (string | number)[][]) {
  function escape(x: string | number) {
    const raw = typeof x === 'string' && /^\s*[\-+=@＋－＝＠]/u.test(x) ? "'" + x : String(x);
    return '"' + raw.replaceAll('"', '""') + '"';
  }
  return '\ufeff' + data.map((row) => row.map(escape).join(',')).join('\r\n');
}
export function download(name: string, value: string, mime = 'text/plain;charset=utf-8') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([value], { type: mime }));
  link.download = name;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}
