import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Braces,
  CalendarClock,
  ChartNoAxesCombined,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Download,
  Filter,
  Fingerprint,
  GitBranch,
  GitCompare,
  Layers3,
  ListFilter,
  MousePointer2,
  Network,
  RefreshCcw,
  Search,
  Timer,
  Waypoints,
  X,
} from 'lucide-react';
import { useQuery } from './client';
import {
  clamp,
  csv,
  download,
  empty,
  num,
  parameters,
  pct,
  stamp,
  time,
  type Listing,
  type Overview,
  type Point,
  type Query,
} from './schema';
import {
  Badge,
  Blank,
  Busy,
  Heading,
  Icon,
  Input,
  Pager,
  Pill,
  Progress,
  SampleSize,
  Select,
  TraceTable,
  tint,
  useLab,
} from './ui';

export function Filters({ search = false }: { search?: boolean }) {
  const { info, query, filter } = useLab();
  const filtered = Object.keys(query).some((k) => query[k as keyof Query] !== empty[k as keyof Query]);
  const [advanced, expand] = useState(false);
  return (
    <div className="filters">
      {search && (
        <Input
          name="搜索链路"
          placeholder="Trace ID、操作名或服务"
          value={query.q}
          change={(q) => filter({ q })}
        />
      )}
      {!search && query.q && (
        <button className="filter-tag" onClick={() => filter({ q: '' })}>
          <Search />
          {query.q}
          <X />
        </button>
      )}
      <Select
        name="筛选服务"
        icon={Layers3}
        value={query.service}
        choose={(service) => filter({ service })}
      >
        <option value="">全部服务</option>
        {info.services.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </Select>
      <Select
        name="筛选操作"
        icon={Braces}
        value={query.operation}
        choose={(operation) => filter({ operation })}
      >
        <option value="">全部操作</option>
        {info.operations.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </Select>
      <Select
        name="筛选版本"
        icon={GitBranch}
        value={query.release}
        choose={(release) => filter({ release })}
      >
        <option value="">所有版本</option>
        {info.releases.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </Select>
      <Select
        name="筛选结果"
        icon={Filter}
        value={query.outcome}
        choose={(outcome) => filter({ outcome: outcome as Query['outcome'] })}
      >
        <option value="all">全部状态</option>
        <option value="error">含错误</option>
        <option value="ok">无错误</option>
        <option value="invalid">结构异常</option>
        <option value="replay">可回放</option>
      </Select>
      {search && (
        <Icon
          label="时间和延迟筛选"
          icon={ListFilter}
          click={() => expand(!advanced)}
          pressed={advanced}
        />
      )}
      {filtered && (
        <button className="text" onClick={() => filter(empty)}>
          <RefreshCcw />
          重置
        </button>
      )}
      {advanced && (
        <div className="extras">
          <label>
            最低耗时
            <input
              type="number"
              value={query.minimum / 1000 || ''}
              min={0}
              max={86400000}
              step="any"
              placeholder="0"
              onChange={(e) =>
                filter({ minimum: clamp(Math.round(Number(e.target.value) * 1000), 0, 86_400_000_000) })
              }
            />
            ms
          </label>
          <Select
            name="时间窗口"
            icon={CalendarClock}
            value={query.after && info.end ? Math.round((info.end - query.after) / 60_000) : 0}
            choose={(v) =>
              filter({
                after: v === '0' || !info.end ? 0 : Math.max(0, info.end - Number(v) * 60_000),
                before: 0,
              })
            }
          >
            <option value="0">全部时间</option>
            <option value="5">末尾 5 分钟</option>
            <option value="15">末尾 15 分钟</option>
            <option value="60">末尾 1 小时</option>
            <option value="1440">末尾 24 小时</option>
          </Select>
          <small>以此工作区最后一条请求为窗口终点</small>
        </div>
      )}
      {!advanced && !!query.minimum && (
        <button className="filter-tag" onClick={() => filter({ minimum: 0 })}>
          ≥ {time(query.minimum)}
          <X />
        </button>
      )}
      {!advanced && !!query.after && (
        <button className="filter-tag" onClick={() => filter({ after: 0 })}>
          {stamp(query.after)} 起<X />
        </button>
      )}
    </div>
  );
}
export function NoRows() {
  const { filter, info, navigate } = useLab();
  return (
    <Blank
      icon={Fingerprint}
      title={info.count ? '没有匹配的链路' : '还没有本机数据'}
      action={
        info.count ? (
          <button className="outline" onClick={() => filter(empty)}>
            清除筛选
          </button>
        ) : (
          <button className="primary" onClick={() => navigate('ingest')}>
            接入数据
            <ArrowRight />
          </button>
        )
      }
    >
      {info.count ? '试试不同的服务、版本或耗时。' : '从本机 SDK 发送 OTLP，或导入一份示例数据。'}
    </Blank>
  );
}
export function SearchPage() {
  const { space, query, revision, navigate } = useLab();
  const [order, sort] = useState('recent');
  const where = parameters(space, query) + '&order=' + order;
  const [{ page, key }, select] = useState({ page: 0, key: where });
  const index = key === where ? page : 0;
  const limit = 20;
  const result = useQuery<Listing>(
    '/api/traces' + where + '&limit=' + limit + '&offset=' + index * limit,
    revision,
    undefined,
    100,
  );
  const listing = result.value;
  return (
    <main className="page">
      <Heading
        title="链路检索"
        detail="在请求、服务和操作名之间定位调用。"
        actions={
          <button className="outline" onClick={() => navigate('overview')}>
            <ChartNoAxesCombined />
            查看总览
          </button>
        }
      />
      <Filters search />
      <article className="box listing">
        <div className="sub-head">
          <h2>
            <ClipboardList />
            请求列表{listing && <Pill>{num(listing.matched)}</Pill>}
          </h2>
          <div className="actions">
            <Select name="列表排序" value={order} choose={sort}>
              <option value="recent">时间倒序</option>
              <option value="slow">耗时最长</option>
              <option value="errors">错误最多</option>
            </Select>
            <Icon
              icon={Download}
              label="导出当前页 CSV"
              disabled={!listing?.rows.length}
              click={() => {
                if (listing)
                  download(
                    'spanlume-traces.csv',
                    csv([
                      [
                        'trace',
                        'operation',
                        'service',
                        'version',
                        'duration_us',
                        'spans',
                        'errors',
                        'utc_ms',
                      ],
                      ...listing.rows.map((t) => [
                        t.trace,
                        t.name,
                        t.service,
                        t.version,
                        t.duration,
                        t.count,
                        t.errors,
                        t.start,
                      ]),
                    ]),
                    'text/csv;charset=utf-8',
                  );
              }}
            />
          </div>
        </div>
        {!listing ? (
          <Busy error={result.error} retry={result.retry} />
        ) : listing.rows.length ? (
          <>
            <TraceTable rows={listing.rows} />
            <Pager
              total={listing.matched}
              size={limit}
              page={index}
              on={(n) => {
                select({ key: where, page: n });
                document.querySelector('.workspace')?.scrollTo({ top: 0 });
              }}
            />
          </>
        ) : (
          <NoRows />
        )}
      </article>
    </main>
  );
}

export function Spark({
  points,
  mode,
}: {
  points: Point[];
  mode: 'duration' | 'errors' | 'volume' | 'structure';
}) {
  const series = Array.from({ length: 24 }, (_, i) => {
    const bins = points.slice(
      Math.floor((i * points.length) / 24),
      Math.floor(((i + 1) * points.length) / 24),
    );
    if (mode === 'duration') return Math.max(0, ...bins.map((t) => t.duration));
    if (mode === 'errors') return bins.filter((t) => t.errors > 0).length;
    if (mode === 'volume') return bins.filter((t) => t.duration > 300000).length;
    return bins.filter((t) => !t.eligible).length;
  }).reverse();
  const max = Math.max(...series, 1);
  const path = series
    .map((n, i) => (i ? 'L' : 'M') + (i * 4.18).toFixed(1) + ',' + (26 - (23 * n) / max).toFixed(1))
    .join(' ');
  return (
    <svg viewBox="0 0 98 30" className="spark" aria-hidden>
      <path d={path + ' L96,31 L0,31 Z'} fill="currentColor" opacity=".1" />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function Scatter({ data: d }: { data: Overview }) {
  const { trace } = useLab();
  const [active, set] = useState<Point | null>(null);
  const times = d.points.map((p) => p.start),
    begin = Math.min(...times),
    end = Math.max(...times),
    max = Math.max(1, ...d.points.map((p) => p.duration)) * 1.08;
  const x = (p: Point) => (end === begin ? 50 : (100 * (p.start - begin)) / (end - begin)),
    y = (p: Point) => 100 * (1 - p.duration / max);
  return (
    <article className="box scatter">
      <div className="sub-head">
        <h2>
          <ChartNoAxesCombined />
          请求耗时
        </h2>
        <div className="plot-legend">
          <span>
            <i />
            正常
          </span>
          <span>
            <i />
            含错误
          </span>
          <span>
            <i />
            P95
          </span>
        </div>
      </div>
      <div className="scatter-chart" onMouseLeave={() => set(null)}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="chart-line" style={{ top: i * 25 + '%' }}>
            <small>{time(max * (1 - i / 4), 0)}</small>
          </div>
        ))}
        {(begin === end ? [1] : [0, 1, 2, 3, 4]).map((i) => (
          <small key={i} className="chart-x" style={{ left: (begin === end ? 50 : i * 25) + '%' }}>
            {stamp(begin + ((end - begin) * i) / 4)}
          </small>
        ))}
        {d.durations && (
          <div
            className="p95"
            title={'P95 ' + time(d.durations.p95)}
            style={{ top: (1 - d.durations.p95 / max) * 100 + '%' }}
          />
        )}
        <svg className="points" viewBox="0 0 1000 300" preserveAspectRatio="none">
          {d.points.map((p) => (
            <circle
              key={p.trace}
              cx={x(p) * 10}
              cy={y(p) * 3}
              r={p.errors ? 6.3 : 5}
              fill={p.errors ? '#e65461' : '#5677f1'}
              opacity={active === p ? 1 : 0.76}
              onMouseEnter={() => set(p)}
              onClick={() => trace(p.trace)}
            >
              <title>{p.name + ' · ' + time(p.duration)}</title>
            </circle>
          ))}
        </svg>
        {active && (
          <div
            className="data-bubble"
            style={{ left: clamp(x(active), 22, 78) + '%', top: y(active) + '%' }}
          >
            <b>{active.name}</b>
            <span>
              {stamp(active.start)} · {time(active.duration)} · {active.version}
            </span>
          </div>
        )}
      </div>
      <div className="chart-caption">
        <MousePointer2 />
        点选一次请求查看瀑布图
        <SampleSize sample={d.sample} matched={d.matched} />
      </div>
    </article>
  );
}
function Critical({ data }: { data: Overview }) {
  const { navigate, filter } = useLab();
  return (
    <article className="box contribution">
      <div className="sub-head">
        <h2>
          <Network />
          关键分支自身耗时
        </h2>
        <Icon label="进入服务拓扑" icon={ArrowUpRight} click={() => navigate('topology')} />
      </div>
      <div className="contribution-list">
        {data.services.slice(0, 6).map((s) => (
          <button
            key={s.service}
            className="service-weight"
            onClick={() => {
              filter({ service: s.service });
              navigate('search');
            }}
          >
            <Badge service={s.service} label />
            <Progress value={s.critical} of={data.wall} color={tint(s.service)} />
            <b>{pct(s.critical, data.wall)}</b>
          </button>
        ))}
      </div>
      <div className="chart-caption">
        <Timer />
        另有 {pct(data.release, data.wall)} 为关键分支启动偏移
      </div>
    </article>
  );
}

export function Dashboard() {
  const { where, revision, navigate, filter, space, query } = useLab();
  const data = useQuery<Overview>('/api/overview' + where, revision);
  const d = data.value;
  const slow = useQuery<Listing>(
    '/api/traces' + parameters(space, query) + '&order=slow&limit=6',
    revision,
  );
  return (
    <main className="page">
      <Heading
        title="观测总览"
        detail={
          d && d.sample > 0
            ? `${stamp(d.points.at(-1)!.start, true)} 至 ${stamp(d.points[0].start, true)} · 本机时间`
            : '按请求的开始时间统计'
        }
        actions={
          <button className="primary" onClick={() => navigate('replay')}>
            <Activity />
            批量回放
            <ArrowRight />
          </button>
        }
      />
      <Filters />
      {!d ? (
        <Busy error={data.error} retry={data.retry} />
      ) : !d.sample ? (
        <NoRows />
      ) : (
        <>
          <section className="kpis">
            {(
              [
                [
                  Fingerprint,
                  '匹配请求',
                  num(d.matched),
                  'volume',
                  '蓝线表示每组中超过 300 ms 的请求数',
                ],
                [Timer, 'P95 耗时', time(d.durations?.p95), 'duration', '每组最大耗时趋势'],
                [
                  CircleAlert,
                  '含错误的请求',
                  pct(d.errorTraces, d.sample),
                  'errors',
                  '包括根请求成功的情况',
                ],
                [CheckCheck, '可回放链路', num(d.eligible), 'structure', '折线显示每组结构异常数'],
              ] as const
            ).map(([Icon, label, value, mode, hint]) => (
              <div className={'box kpi ' + mode} key={label} title={hint}>
                <span>
                  <Icon />
                  {label}
                </span>
                <div>
                  <b>{value}</b>
                  <Spark points={d.points} mode={mode} />
                </div>
                <small>
                  {mode === 'volume'
                    ? `统计样本 ${num(d.sample)} 条`
                    : mode === 'duration'
                      ? 'P50 ' + time(d.durations?.p50) + ' · P99 ' + time(d.durations?.p99)
                      : mode === 'errors'
                        ? `含错 ${d.errorTraces} · 请求失败 ${d.failed}`
                        : `排除 ${d.sample - d.eligible} 条结构异常`}
                </small>
              </div>
            ))}
          </section>
          <div className="dashboard-grid">
            <Scatter data={d} />
            <Critical data={d} />
          </div>
          <article className="box releases">
            <div className="sub-head">
              <h2>
                <GitCompare />
                版本比较
              </h2>
              <small>按根服务版本分组</small>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>版本</th>
                    <th>样本数</th>
                    <th>含错比例</th>
                    <th>P50</th>
                    <th>P95</th>
                    <th>P99</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {d.versions.map((v) => (
                    <tr key={v.release}>
                      <td>
                        <Pill tone="blue">
                          <GitBranch />
                          {v.release || '未标记'}
                        </Pill>
                      </td>
                      <td>{num(v.count)}</td>
                      <td>{pct(v.errors, v.count)}</td>
                      <td>{time(v.quantiles.p50)}</td>
                      <td>
                        <b>{time(v.quantiles.p95)}</b>
                      </td>
                      <td>{time(v.quantiles.p99)}</td>
                      <td>
                        {v.release && (
                          <button
                            className="text"
                            onClick={() => {
                              filter({ release: v.release });
                              navigate('search');
                            }}
                          >
                            查看链路
                            <ChevronRight />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
          <article className="box listing">
            <div className="sub-head">
              <h2>
                <Waypoints />
                最慢请求
              </h2>
              <button className="text" onClick={() => navigate('search')}>
                全部链路
                <ArrowRight />
              </button>
            </div>
            {slow.value ? (
              <TraceTable rows={slow.value.rows} />
            ) : (
              <Busy error={slow.error} retry={slow.retry} />
            )}
          </article>
        </>
      )}
    </main>
  );
}
