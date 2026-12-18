import { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  BookmarkPlus,
  ChartGantt,
  ChartNoAxesCombined,
  ChevronRight,
  Clock4,
  Download,
  Filter,
  FlaskConical,
  GitFork,
  Info,
  Layers3,
  Lock,
  MoveRight,
  Plus,
  RefreshCcw,
  SlidersHorizontal,
  Target,
  Timer,
  Waypoints,
  X,
} from 'lucide-react';
import { useDelayed, useQuery } from './client';
import {
  baseline,
  clamp,
  csv,
  download,
  issues,
  num,
  parameters,
  pct,
  short,
  stamp,
  time,
  type Detail,
  type Model,
  type Policy,
  type ProjectionRow,
  type Replay,
} from './schema';
import {
  Badge,
  Busy,
  Heading,
  Icon,
  IssueList,
  Pager,
  Pill,
  SampleSize,
  Segment,
  Select,
  swatch,
  tint,
  useLab,
} from './ui';
import { Filters, NoRows } from './Overview';
import { BudgetDialog } from './Budget';

function Setup({ services }: { services: string[] }) {
  const { model, change, space, explain, target } = useLab();
  const [solving, run] = useState(false);
  const [to, pick] = useState('');
  const chosen = Object.entries(model.targets);
  const available = services.filter((s) => !Object.hasOwn(model.targets, s));
  const next = available.includes(to) ? to : available[0];
  function update(service: string, reduction?: number) {
    const targets: Record<string, number> = Object.assign(Object.create(null), model.targets);
    if (reduction == null) delete targets[service];
    else targets[service] = reduction;
    change({ ...model, targets });
  }
  return (
    <aside className="box setup">
      <div className="sub-head">
        <h2>
          <SlidersHorizontal />
          加速假设
        </h2>
        <Icon icon={RefreshCcw} label="重置回放模型" click={() => change(baseline(space))} />
      </div>
      <div className="setup-body">
        <p>只缩短服务的自身耗时，排除子调用覆盖的区间。</p>
        {chosen.map(([s, val]) => (
          <div key={s} className="assumption" style={swatch(s)}>
            <div className="split">
              <Badge service={s} label />
              <Icon icon={X} label={'移除 ' + s} click={() => update(s)} />
            </div>
            <label>
              <span>
                耗时减少 <b>{val}%</b>
              </span>
              <input
                aria-label={s + ' 耗时减少比例'}
                type="range"
                min={0}
                max={100}
                step={1}
                value={val}
                onChange={(e) => update(s, +e.target.value)}
                style={{
                  backgroundImage: `linear-gradient(to right,${tint(s)} 0 ${val}%,#e4e9f2 ${val}% 100%)`,
                }}
              />
            </label>
            {!services.includes(s) && <small>此服务不在当前范围</small>}
          </div>
        ))}
        {available.length > 0 && chosen.length < 12 && (
          <div className="add-service">
            <Select name="待添加服务" value={next} choose={pick}>
              {available.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <Icon icon={Plus} label="添加加速服务" click={() => update(next, 30)} />
          </div>
        )}
        {!chosen.length && <small>添加一个服务以观察变化。</small>}
        <hr />
        <h3>后续调用的启动时机</h3>
        <Segment
          value={model.policy}
          items={[
            ['compact', '允许提前', GitFork],
            ['pinned', '固定启动', Lock],
          ]}
          choose={(v) => change({ ...model, policy: v as Policy })}
        />
        <p>
          {model.policy === 'compact'
            ? '同一并行组内保留启动偏移。每个后续组可随前组完成而提前。'
            : '每个并行组在父调用内维持原启动偏移，提前完成的时间可能被等待抵消。'}
        </p>
        <label className="slo">
          耗时目标
          <input
            aria-label="耗时目标（毫秒）"
            type="number"
            min={1}
            max={86_400_000}
            value={model.slo / 1000}
            onChange={(e) =>
              change({ ...model, slo: clamp(Math.round(+e.target.value), 1, 86_400_000) * 1000 })
            }
          />
          ms
        </label>
        {!target.tid && (
          <button
            className="soft sweep-launch"
            disabled={!chosen.length}
            onClick={() => run(true)}
            title={chosen.length ? '求最小达标降幅' : '请先添加待分析的服务'}
          >
            <Target />
            反推 P95 达标条件
          </button>
        )}
        {solving && !target.tid && chosen.length > 0 && <BudgetDialog close={() => run(false)} />}
        <button className="text" onClick={() => explain('help')}>
          <Info />
          了解计算边界
        </button>
      </div>
    </aside>
  );
}
function Shift({ before, after, caption }: { before: number; after: number; caption: string }) {
  return (
    <article className="box shift">
      <div>
        <span>{caption} · 观测值</span>
        <b>{time(before, 2)}</b>
      </div>
      <MoveRight />
      <div>
        <span>回放估计</span>
        <b>{time(after, 2)}</b>
      </div>
      <div className="gain">
        <ArrowDownRight />
        {pct(before - after, before)}
        <small>缩短 {time(before - after, 2)}</small>
      </div>
    </article>
  );
}
function Bands({ data: d }: { data: Detail }) {
  const { trace } = useLab();
  return (
    <article className="box bands">
      <div className="sub-head">
        <h2>
          <ChartGantt />
          重排后的时间线
        </h2>
        <div className="plot-legend">
          <span>
            <i className="gray" />
            原位置
          </span>
          <span>
            <i />
            回放位置
          </span>
        </div>
      </div>
      <div className="scroll">
        <div className="bands-inner">
          {d.spans.map((s) => {
            if (!s.next) return null;
            const delta = s.end - s.start - s.next.duration;
            const width = (value: number) => (100 * value) / d.duration + '%';
            return (
              <button
                className="band"
                key={s.sid}
                title={s.name + ' · ' + time(s.end - s.start) + ' → ' + time(s.next.duration)}
                onClick={() => trace(d.trace, s.sid)}
              >
                <div style={{ paddingLeft: Math.min(s.depth, 5) * 8 }}>
                  <Badge service={s.service} />
                  <span className="truncate">{s.name}</span>
                </div>
                <div className="comparison">
                  <i style={{ left: width(s.start), width: width(s.end - s.start) }} />
                  <i
                    style={{
                      left: width(s.next.start),
                      width: width(s.next.duration),
                      background: tint(s.service),
                    }}
                  />
                </div>
                <span className={delta > 0 ? 'gain-value' : ''}>
                  {delta > 0 ? '−' + time(delta) : '—'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </article>
  );
}
function Solo({ tid, model }: { tid: string; model: Model }) {
  const { space, revision, edit, trace, target, model: current } = useLab();
  const res = useQuery<Detail>(`/api/trace/${tid}/replay` + parameters(space), revision, model);
  const alt = useQuery<Detail>(`/api/trace/${tid}/replay` + parameters(space), revision, {
    ...model,
    policy: model.policy === 'pinned' ? 'compact' : 'pinned',
  });
  const d = res.value ?? res.previous;
  if (res.error || !d) return <Busy error={res.error} retry={res.retry} />;
  if (!d.eligible || d.projected === null) return <IssueList flags={d.flags} />;
  const switches = d.spans.filter((s) => s.next && s.critical !== s.next.critical);
  return (
    <div className={'experiment-results ' + (res.loading ? 'pending' : '')}>
      <div className="actions context-row">
        <button className="text" onClick={() => trace(tid, target.sid)}>
          <Layers3 />
          {d.name} · {short(tid)}
        </button>
        <button
          className="outline"
          disabled={res.loading || current !== model}
          onClick={() =>
            edit({
              trace: tid,
              sid: target.sid ?? '',
              model,
              title: '回放 · ' + d.name,
              body: `观测 ${time(d.duration)}，${model.policy === 'compact' ? '允许后续调用提前' : '固定后续启动时机'}时估计为 ${time(d.projected)}。\n\n请用实测核对以下假设\n${Object.entries(
                model.targets,
              )
                .map(([s, p]) => s + ' 自身耗时减少 ' + p + '%')
                .join('\n')}`,
            })
          }
        >
          <BookmarkPlus />
          保存为笔记
        </button>
      </div>
      <Shift before={d.duration} after={d.projected} caption="总耗时" />
      <div className="notice">
        <FlaskConical />
        <div>
          <b>
            {switches.length ? switches.length + ' 个 Span 的关键分支归属发生变化' : '关键分支未切换'}
          </b>
          <span>
            {alt.error
              ? '另一种假设暂时不可用。'
              : alt.value
                ? (model.policy === 'compact' ? '固定启动' : '允许提前') +
                  '时，估计为 ' +
                  time(alt.value.projected) +
                  '。'
                : '正在计算另一种假设… '}
            目标 {time(model.slo)}，当前回放{d.projected <= model.slo ? '达标' : '仍超时'}。
          </span>
        </div>
      </div>
      <Bands data={d} />
    </div>
  );
}
function Trend({ d, policy }: { d: Replay; policy: Policy }) {
  const { navigate } = useLab();
  const rows = [...d.rows].reverse();
  const max = Math.max(...rows.map((r) => r.original), 1) * 1.1;
  const cap = Math.max(1, rows.length - 1);
  const [hover, focus] = useState<number | null>(null);
  const active = hover == null ? undefined : rows[hover];
  const position = (r: ProjectionRow, key: 'original' | Policy) => 100 * (1 - r[key] / max);
  function path(key: 'original' | Policy) {
    return rows
      .map((r, i) => (i ? 'L' : 'M') + ((100 * i) / cap).toFixed(2) + ',' + position(r, key).toFixed(2))
      .join(' ');
  }
  return (
    <article className="box trend">
      <div className="sub-head">
        <h2>
          <ChartNoAxesCombined />
          逐条回放
        </h2>
        <div className="plot-legend">
          <span>
            <i className="gray" />
            观测
          </span>
          <span>
            <i />
            回放
          </span>
          <span>
            <i />
            目标
          </span>
        </div>
      </div>
      <div
        className="trend-canvas"
        onMouseLeave={() => focus(null)}
        onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          focus(clamp(Math.round((cap * (e.clientX - b.left)) / b.width), 0, rows.length - 1));
        }}
        onClick={() => {
          if (active) navigate('replay', active.trace);
        }}
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="chart-line" style={{ top: (i * 100) / 3 + '%' }}>
            <small>{time(max * (1 - i / 3), 0)}</small>
          </div>
        ))}
        {[0, 1, 2, 3].map((i) => (
          <small key={i} className="chart-x" style={{ left: (i * 100) / 3 + '%' }}>
            {stamp(rows[Math.round((i * (rows.length - 1)) / 3)].start)}
          </small>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path
            d={path('original')}
            fill="none"
            stroke="#bdc6d8"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={path(policy)}
            fill="none"
            stroke="#526de6"
            strokeWidth="1.7"
            vectorEffect="non-scaling-stroke"
          />
          {d.slo < max && (
            <path
              d={'M0 ' + 100 * (1 - d.slo / max) + 'H100'}
              strokeDasharray="5 4"
              stroke="#e09341"
              strokeWidth="1.3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {rows.length === 1 && (
          <i className="one-point" style={{ top: position(rows[0], policy) + '%' }} />
        )}
        {hover != null && active && (
          <>
            <i className="guide-line" style={{ left: (hover / cap) * 100 + '%' }} />
            <div
              className="data-bubble"
              style={{
                left: clamp((hover / cap) * 100, 20, 80) + '%',
                top: position(active, policy) + '%',
              }}
            >
              <b>
                {time(active.original)} → {time(active[policy])}
              </b>
              <span>
                {stamp(active.start)} · {short(active.trace)}
              </span>
            </div>
          </>
        )}
      </div>
    </article>
  );
}
function Batch({ model }: { model: Model }) {
  const { where, revision, navigate, model: current } = useLab();
  const result = useQuery<Replay>('/api/replay' + where, revision, model);
  const d = result.value ?? result.previous;
  const [cursor, set] = useState(0);
  const [sort, order] = useState('gain');
  if (!d || result.error) return <Busy error={result.error} retry={result.retry} />;
  if (!d.sample) return <NoRows />;
  const p = model.policy;
  const before = d.summary.original.quantiles,
    after = d.summary[p].quantiles;
  const list = d.rows
    .slice()
    .sort((a, b) =>
      sort === 'gain' ? b.original - b[p] - (a.original - a[p]) : b.original - a.original,
    );
  const pageSize = 10,
    page = clamp(cursor, 0, Math.max(0, Math.ceil(list.length / pageSize) - 1));
  const dump = () =>
    download(
      'spanlume-replay.csv',
      csv([
        [
          'trace',
          'operation',
          'start_utc_ms',
          'observed_us',
          'compact_us',
          'pinned_us',
          'target_us',
          'reductions',
        ],
        ...d.rows.map((r) => [
          r.trace,
          r.name,
          r.start,
          r.original,
          r.compact,
          r.pinned,
          d.slo,
          JSON.stringify(d.targets),
        ]),
      ]),
      'text/csv;charset=utf-8',
    );
  return (
    <div className={'experiment-results ' + (result.loading ? 'pending' : '')}>
      <div className="split context-row">
        <SampleSize sample={d.sample} matched={d.matched} />
        <Pill tone="ok">可回放 {num(d.eligible)} 条</Pill>
        <button
          className="outline"
          disabled={!d.eligible || result.loading || current !== model}
          onClick={dump}
        >
          <Download />
          导出 CSV
        </button>
      </div>
      {d.sample !== d.eligible && (
        <div className="notice warn">
          <Filter />
          <div>
            <b>已排除 {d.sample - d.eligible} 条</b>
            <span>
              {Object.entries(d.excluded)
                .map(([k, n]) => issues[k] + ' ' + n)
                .join(' · ')}
              ，原因可能重叠。
            </span>
          </div>
        </div>
      )}
      {before && after && (
        <>
          <Shift before={before.p95} after={after.p95} caption="P95" />
          <article className="box bench">
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>假设</th>
                    <th>P50</th>
                    <th>P95</th>
                    <th>P99</th>
                    <th>超出目标</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['original', '原始观测'],
                      ['compact', '允许提前'],
                      ['pinned', '固定启动'],
                    ] as const
                  ).map(([key, label]) => {
                    const { quantiles: q, misses } = d.summary[key];
                    return (
                      <tr key={key} className={key === p ? 'active' : ''}>
                        <td>{label}</td>
                        <td>{time(q?.p50)}</td>
                        <td>
                          <b>{time(q?.p95)}</b>
                        </td>
                        <td>{time(q?.p99)}</td>
                        <td>
                          {misses} / {d.eligible}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </article>
          <Trend d={d} policy={p} />
          <article className="box results">
            <div className="sub-head">
              <h2>
                <Timer />
                请求明细
              </h2>
              <Select name="回放排序" value={sort} choose={order}>
                <option value="gain">缩短最多</option>
                <option value="slow">观测最慢</option>
              </Select>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Trace ID</th>
                    <th>观测</th>
                    <th>允许提前</th>
                    <th>固定启动</th>
                    <th>缩短</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.slice(page * pageSize, (page + 1) * pageSize).map((row) => (
                    <tr key={row.trace}>
                      <td>
                        <button className="mono" onClick={() => navigate('replay', row.trace)}>
                          {short(row.trace)}
                        </button>
                      </td>
                      <td>{time(row.original)}</td>
                      <td>{time(row.compact)}</td>
                      <td>{time(row.pinned)}</td>
                      <td className="gain-value">{time(row.original - row[p])}</td>
                      <td>
                        <Icon
                          label={'回放 ' + row.trace}
                          icon={ChevronRight}
                          click={() => navigate('replay', row.trace)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={list.length} page={page} size={pageSize} on={set} />
          </article>
        </>
      )}
    </div>
  );
}
export function ReplayPage() {
  const { info, target, navigate, model, space, revision } = useLab();
  const tid = target.tid;
  const [last, remember] = useState(tid);
  useEffect(() => {
    if (tid) remember(tid);
  }, [tid]);
  const next = useDelayed(model, 125);
  const detail = useQuery<Detail>(tid ? '/api/trace/' + tid + parameters(space) : null, revision);
  return (
    <main className="page replay">
      <Heading
        title="性能回放"
        detail="对观测到的同步调用做反事实估计。需通过实测验证。"
        actions={
          <Segment
            value={tid ? 'solo' : 'batch'}
            choose={(v) =>
              v === 'batch' ? navigate('replay') : last ? navigate('replay', last) : navigate('search')
            }
            items={[
              ['solo', last ? '单条请求' : '选择请求', ChartGantt],
              ['batch', '批量回放', Waypoints],
            ]}
          />
        }
      />
      {!tid && <Filters />}
      <div className="replay-grid">
        <Setup services={detail.value?.services ?? info.services} />
        {tid ? <Solo key={tid} tid={tid} model={next} /> : <Batch model={next} />}
      </div>
      <p className="method-note">
        <Clock4 />
        分位数在重排后的样本上重新计算。两种模型保留相同的并行组，均未模拟负载变化、缓存影响或调度竞争。
      </p>
    </main>
  );
}
