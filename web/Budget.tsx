import { useState } from 'react';
import {
  ArrowUpRight,
  ChartSpline,
  Check,
  CircleAlert,
  Diamond,
  GitFork,
  Lock,
  Target,
  Waypoints,
} from 'lucide-react';
import { useQuery } from './client';
import { num, time, type Policy } from './schema';
import { Busy, Modal, Select, useLab } from './ui';

type Point = { percent: number; p95: number };
type Result = {
  minimum: number | null;
  previous: number | null;
  at: number | null;
  floor: number;
  curve: Point[];
};
type Budget = {
  matched: number;
  sample: number;
  eligible: number;
  affected: number;
  focus: string;
  slo: number;
  revision: number;
  policies: Record<Policy, Result>;
};
const policies = [
  ['compact', '允许提前', GitFork],
  ['pinned', '固定启动', Lock],
] as const;

function Curve({ report: r }: { report: Budget }) {
  const [hover, inspect] = useState(50);
  const a = r.policies.compact.curve,
    b = r.policies.pinned.curve;
  const values = [...a, ...b].map((p) => p.p95);
  const low = Math.min(...values),
    high = Math.max(...values),
    spread = Math.max(0.001, high - low);
  const top = high + 0.1 * spread,
    bottom = Math.max(0, low - 0.1 * spread);
  const y = (v: number) => (100 * (top - v)) / (top - bottom);
  const d = (list: Point[]) =>
    list.map((p, i) => (i ? 'L' : 'M') + p.percent + ' ' + y(p.p95)).join(' ');
  const item = (list: Point[]) => list.find((p) => p.percent === hover)!;
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    inspect(Math.max(0, Math.min(100, Math.round(((event.clientX - box.left) * 10) / box.width) * 10)));
  };
  return (
    <section className="sweep-graph">
      <div className="sweep-readout">
        <ChartSpline />
        <strong>自身耗时 −{hover}%</strong>
        <span>
          允许提前 <b>{time(item(a).p95, 2)}</b>
        </span>
        <span>
          固定启动 <b>{time(item(b).p95, 2)}</b>
        </span>
      </div>
      <div className="sweep-plot" onPointerMove={move} onPointerDown={move}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="chart-line" style={{ top: (i * 100) / 3 + '%' }}>
            <small>{time(top - (i * (top - bottom)) / 3, 1)}</small>
          </div>
        ))}
        {[0, 20, 40, 60, 80, 100].map((x) => (
          <small className="chart-x" style={{ left: x + '%' }} key={x}>
            {x}%
          </small>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={d(a) + ' ' + d([...b].reverse()).replace(/^M/, 'L') + 'Z'} fill="#edf2fe" />
          {policies.map(([p]) => (
            <path
              key={p}
              d={d(r.policies[p].curve)}
              fill="none"
              stroke={p === 'compact' ? '#3f63e6' : '#0c978a'}
              vectorEffect="non-scaling-stroke"
              strokeWidth="2.25"
            />
          ))}
          {r.slo >= bottom && r.slo <= top && (
            <path
              d={'M0 ' + y(r.slo) + 'h100'}
              fill="none"
              stroke="#da8e31"
              strokeDasharray="5 4"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <i className="guide-line" style={{ left: hover + '%' }} />
        {[a, b].map((list, i) => (
          <i
            className={'sweep-point p' + i}
            key={i}
            style={{ left: hover + '%', top: y(item(list).p95) + '%' }}
          />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={10}
        value={hover}
        onChange={(e) => inspect(+e.target.value)}
        aria-label="查看曲线的耗时降幅"
      />
    </section>
  );
}
export function BudgetDialog({ close }: { close: () => void }) {
  const { model, where, revision, change, say } = useLab();
  const names = Object.keys(model.targets);
  const [focus, choose] = useState(names[0]);
  const reply = useQuery<Budget>('/api/budget' + where, revision, { ...model, focus });
  const r = reply.value;
  function apply(policy: Policy, percent: number) {
    change({ ...model, targets: { ...model.targets, [focus]: percent }, policy });
    close();
    say('已把 ' + percent + '% 降幅带回批量回放');
  }
  return (
    <Modal title="反推 P95 达标条件" icon={Target} wide close={close}>
      <div className="sweep-controls">
        <Select name="反推服务" value={focus} choose={choose} icon={Waypoints}>
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </Select>
        <span>
          <Diamond />
          目标 <b>{time(model.slo)}</b>
        </span>
      </div>
      {reply.error || !r ? (
        <Busy error={reply.error} retry={reply.retry} />
      ) : !r.eligible ? (
        <p>当前筛选没有可回放的链路。</p>
      ) : (
        <>
          <p className="sweep-copy">
            固定其余降幅，按 1% 精度找出首次达标点。{num(r.eligible)} 条有效样本中，{num(r.affected)}{' '}
            条调用该服务。全部有效样本参与排序。
          </p>
          <div className="sweep-cards">
            {policies.map(([key, name, Symbol]) => {
              const m = r.policies[key],
                n = m.minimum;
              return (
                <article key={key} className={key}>
                  <h3>
                    <Symbol />
                    {name}
                  </h3>
                  <strong>{n == null ? '无法达标' : n === 0 ? '已达标' : '至少减少 ' + n + '%'}</strong>
                  <div>
                    {n == null ? (
                      <>
                        <CircleAlert />
                        全部消除后仍为 {time(m.floor, 2)}
                      </>
                    ) : (
                      <>
                        <Check />
                        达标时 P95 为 {time(m.at, 2)}
                      </>
                    )}
                  </div>
                  {n != null && n > 0 && (
                    <div>
                      {n - 1}% 时仍为 {time(m.previous, 2)}
                    </div>
                  )}
                  {n != null && (
                    <button
                      className="text"
                      onClick={() => apply(key, n)}
                      disabled={reply.loading}
                      aria-label={'应用' + name + '降幅 ' + n + '%'}
                    >
                      应用到回放
                      <ArrowUpRight />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          <Curve report={r} />
          <p className="sweep-copy">
            折线连接实算采样点，阴影表示两种时序假设的差距。阈值由原始纳秒值判断，展示时已取舍小数。实际收益需要复测。
          </p>
        </>
      )}
    </Modal>
  );
}
