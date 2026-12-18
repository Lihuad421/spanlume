import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Box,
  ChevronRight,
  GitFork,
  Maximize2,
  Minus,
  MousePointer2,
  Network,
  Plus,
  Search,
  Table2,
} from 'lucide-react';
import { connector, layout } from './layout';
import { clamp, num, pct, time, type Overview, type Service } from './schema';
import {
  Badge,
  Busy,
  Heading,
  Icon,
  Pager,
  Pill,
  Progress,
  SampleSize,
  Segment,
  Select,
  tint,
  useLab,
} from './ui';
import { Filters, NoRows } from './Overview';
import { useQuery } from './client';

function Graph({
  services,
  data,
  focus,
  choose,
}: {
  services: Service[];
  data: Overview;
  focus: Service;
  choose: (s: string) => void;
}) {
  const [zoom, scale] = useState(1),
    [tone, color] = useState('latency');
  const [width, size] = useState(800);
  const area = useRef<HTMLDivElement>(null);
  const map = useMemo(() => layout(services, data.edges), [services, data.edges]);
  const by = new Map(services.map((s) => [s.service, s]));
  const points = new Map(map.vertices.map((v) => [v.service, v]));
  const level = Math.max(0.78, Math.min(1.35, (width - 16) / map.width)) * zoom;
  const name = focus.service;
  const incidents = map.edges.filter((e) => e.from === name || e.to === name);
  const neighbors = new Set(incidents.flatMap((e) => [e.from, e.to]));
  const max = Math.max(1, ...map.edges.map((e) => e.calls));
  useEffect(() => {
    const listener = new ResizeObserver(([entry]) => size(entry.contentRect.width));
    listener.observe(area.current!);
    return () => listener.disconnect();
  }, []);
  useEffect(() => {
    const node = area.current?.querySelector('[aria-pressed=true]');
    const rect = node?.getBoundingClientRect(),
      frame = area.current?.getBoundingClientRect();
    if (
      rect &&
      frame &&
      (rect.right > frame.right ||
        rect.left < frame.left ||
        rect.bottom > frame.bottom ||
        rect.top < frame.top)
    ) {
      area.current?.scrollBy({
        left: (rect.left + rect.right - frame.left - frame.right) / 2,
        top: (rect.top + rect.bottom - frame.top - frame.bottom) / 2,
      });
    }
  }, [name, zoom]);
  return (
    <article className="box graph">
      <div className="sub-head">
        <h2>
          <GitFork />
          依赖图
        </h2>
        <div className="actions">
          <Segment
            items={[
              ['latency', '耗时'],
              ['errors', '错误'],
              ['calls', '调用量'],
            ]}
            value={tone}
            choose={color}
          />
          <i className="vline" />
          <Icon
            label="缩小"
            icon={Minus}
            disabled={zoom <= 0.7}
            click={() => scale((v) => clamp(v - 0.15, 0.7, 1.9))}
          />
          <Icon label="适配画布" icon={Maximize2} click={() => scale(1)} />
          <Icon
            label="放大"
            icon={Plus}
            disabled={zoom >= 1.9}
            click={() => scale((v) => clamp(v + 0.15, 0.7, 1.9))}
          />
        </div>
      </div>
      <div className="network-view" ref={area}>
        <div className="network-limits" style={{ width: map.width * level, height: map.height * level }}>
          <div
            className="network-plane"
            style={{ width: map.width, height: map.height, transform: `scale(${level})` }}
          >
            <svg
              width={map.width}
              height={map.height}
              viewBox={`0 0 ${map.width} ${map.height}`}
              aria-hidden
            >
              <defs>
                {['#c4cddd', '#5078ee', '#e45467', '#20a38c'].map((shade, j) => (
                  <marker
                    key={shade}
                    id={'cap' + j}
                    viewBox="0 0 10 10"
                    refX={9}
                    refY={5}
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 0 L10 5 L0 10 L2.5 5 Z" fill={shade} />
                  </marker>
                ))}
              </defs>
              {[...map.edges]
                .sort((a, b) => Number(incidents.includes(a)) - Number(incidents.includes(b)))
                .map((edge, i) => {
                  const a = points.get(edge.from)!,
                    b = points.get(edge.to)!;
                  const color =
                    tone === 'errors' && edge.errors > 0
                      ? 2
                      : edge.from === name
                        ? 1
                        : edge.to === name
                          ? 3
                          : 0;
                  return (
                    <path
                      key={JSON.stringify([edge.from, edge.to])}
                      d={connector(a, b, map.height, i)}
                      stroke={['#c4cddd', '#5078ee', '#e45467', '#20a38c'][color]}
                      strokeWidth={tone === 'calls' ? 1 + (edge.calls / max) * 3 : color ? 2.2 : 1.5}
                      fill="none"
                      strokeLinecap="round"
                      markerEnd={`url(#cap${color})`}
                    >
                      <title>
                        {edge.from +
                          ' → ' +
                          edge.to +
                          ' · ' +
                          edge.calls +
                          ' 次 · P95 ' +
                          time(edge.p95)}
                      </title>
                    </path>
                  );
                })}
            </svg>
            {map.vertices.map((v) => {
              const n = by.get(v.service)!;
              const value =
                tone === 'latency'
                  ? 'P95 ' + time(n.p95)
                  : tone === 'calls'
                    ? num(n.calls) + ' 次'
                    : pct(n.errors, n.calls) + ' 错误';
              return (
                <button
                  key={v.service}
                  className={'node ' + (neighbors.has(v.service) ? 'neighbor' : '')}
                  style={{ left: v.x, top: v.y }}
                  aria-label={v.service + ' ' + value}
                  aria-pressed={v.service === name}
                  onClick={() => choose(v.service)}
                >
                  <Badge service={v.service} />
                  <span>
                    <b className="truncate" title={v.service}>
                      {v.service}
                    </b>
                    <small>{value}</small>
                  </span>
                  {n.errors > 0 && <i title={n.errors + ' 个错误'} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="chart-caption">
        <MousePointer2 />
        点选服务查看上下游
        <div className="plot-legend">
          <span>
            <i />
            下游
          </span>
          <span>
            <i className="green" />
            上游
          </span>
        </div>
      </div>
    </article>
  );
}
function ServiceCard({
  focus: s,
  choose,
  data,
}: {
  focus: Service;
  choose: (s: string) => void;
  data: Overview;
}) {
  const { navigate, filter, model, change } = useLab();
  return (
    <aside className="box service-card">
      <div className="sub-head">
        <h2>
          <Network />
          服务档案
        </h2>
      </div>
      <div className="service-body">
        <Badge service={s.service} label />
        <dl>
          <div>
            <dt>关联链路</dt>
            <dd>{num(s.traces)}</dd>
          </div>
          <div>
            <dt>Span 数</dt>
            <dd>{num(s.calls)}</dd>
          </div>
          <div>
            <dt>P95 耗时</dt>
            <dd>{time(s.p95)}</dd>
          </div>
          <div>
            <dt>错误比例</dt>
            <dd>{pct(s.errors, s.calls)}</dd>
          </div>
          <div>
            <dt>关键分支占比</dt>
            <dd>{pct(s.critical, data.wall)}</dd>
          </div>
        </dl>
        <Progress value={s.critical} of={data.wall} color={tint(s.service)} />
        {[true, false].map((incoming) => {
          const Symbol = incoming ? ArrowDownLeft : ArrowUpRight;
          const list = data.edges
            .filter((e) => s.service === (incoming ? e.to : e.from))
            .sort((a, b) => b.calls - a.calls);
          return (
            <div key={String(incoming)} className="adjacent">
              <h3>
                <Symbol />
                {incoming ? '上游服务' : '下游服务'}
                <span>{list.length}</span>
              </h3>
              {list.map((e) => {
                const other = incoming ? e.from : e.to;
                return (
                  <button key={other} onClick={() => choose(other)}>
                    <span className="truncate">{other}</span>
                    <small>{num(e.calls)} 次</small>
                    <ChevronRight />
                  </button>
                );
              })}
              {!list.length && <small>当前样本无记录</small>}
            </div>
          );
        })}
      </div>
      <div className="info-foot">
        <button
          className="outline"
          onClick={() => {
            filter({ service: s.service });
            navigate('search');
          }}
        >
          <Search />
          链路
        </button>
        <button
          className="soft"
          onClick={() => {
            change({ ...model, targets: { [s.service]: 50 } });
            navigate('replay');
          }}
        >
          <Activity />
          回放
        </button>
      </div>
    </aside>
  );
}
export function Topology() {
  const { revision, where, query } = useLab();
  const result = useQuery<Overview>('/api/overview' + where, revision);
  const [focus, choose] = useState(query.service || 'checkout-api'),
    [cursor, set] = useState(0);
  const d = result.value;
  const node = d?.services.find((s) => s.service === focus) ?? d?.services[0];
  const shown = d?.services.slice(0, 28) ?? [];
  if (node && !shown.includes(node)) shown[27] = node;
  const size = 12,
    page = d ? clamp(cursor, 0, Math.max(0, Math.ceil(d.edges.length / size) - 1)) : 0;
  return (
    <main className="page">
      <Heading
        title="服务拓扑"
        detail={
          d
            ? `${num(d.services.length)} 个服务 · ${num(d.edges.length)} 条跨服务依赖 · 按直接父子调用汇总`
            : '正在计算跨服务关系'
        }
        actions={d && <SampleSize matched={d.matched} sample={d.sample} />}
      />
      <Filters />
      {!d ? (
        <Busy error={result.error} retry={result.retry} />
      ) : !node ? (
        <NoRows />
      ) : (
        <>
          <div className="topology-chooser">
            <Select name="服务焦点" icon={Box} value={node.service} choose={choose}>
              {d.services.map((s) => (
                <option key={s.service}>{s.service}</option>
              ))}
            </Select>
            {d.services.length > 28 ? (
              <Pill tone="warn">图中仅保留关键耗时靠前的服务和当前焦点，共 28 个</Pill>
            ) : (
              <small>节点显示服务内 Span 指标，边表示跨服务调用方向</small>
            )}
          </div>
          <div className="network-grid">
            <Graph services={shown} data={d} focus={node} choose={choose} />
            <ServiceCard focus={node} choose={choose} data={d} />
          </div>
          <article className="box listing">
            <div className="sub-head">
              <h2>
                <Table2 />
                依赖明细
              </h2>
              <small>按调用量降序</small>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>调用方</th>
                    <th />
                    <th>被调用方</th>
                    <th>调用次数</th>
                    <th>子调用 P95</th>
                    <th>错误比例</th>
                  </tr>
                </thead>
                <tbody>
                  {[...d.edges]
                    .sort((a, b) => b.calls - a.calls)
                    .slice(page * size, (page + 1) * size)
                    .map((e) => (
                      <tr key={JSON.stringify([e.from, e.to])}>
                        <td>
                          <button onClick={() => choose(e.from)}>
                            <Badge service={e.from} label />
                          </button>
                        </td>
                        <td>
                          <ArrowRight />
                        </td>
                        <td>
                          <button onClick={() => choose(e.to)}>
                            <Badge service={e.to} label />
                          </button>
                        </td>
                        <td>{num(e.calls)}</td>
                        <td>{time(e.p95)}</td>
                        <td>{pct(e.errors, e.calls)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <Pager total={d.edges.length} page={page} size={size} on={set} />
          </article>
        </>
      )}
    </main>
  );
}
