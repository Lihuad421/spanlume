import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  Activity,
  AlertCircle,
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  BookMarked,
  ChartGantt,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock3,
  Database,
  Download,
  FileText,
  GitBranch,
  Layers3,
  Link2,
  ListFilter,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Route,
  ScanSearch,
  Timer,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useQuery } from './client';
import {
  parameters,
  time,
  stamp,
  pct,
  selectSpan,
  short,
  clamp,
  reduction,
  type Detail,
  type Listing,
  type Span,
} from './schema';
import { placement, treeRows, windowFor, zoomRange, type Interval } from './layout';
import {
  Badge,
  Blank,
  Busy,
  Copy,
  Icon,
  Input,
  IssueList,
  Operation,
  Pill,
  Progress,
  Segment,
  SpanFlag,
  Toggle,
  swatch,
  tint,
  useLab,
} from './ui';

function Brush({ doc, range, update }: { doc: Detail; range: Interval; update: (v: Interval) => void }) {
  const length = Math.max(doc.duration, 1);
  const anchor = useRef<{
    offset: number;
    original: Interval;
    mode: 'select' | 'start' | 'end' | 'move';
  } | null>(null);
  const px = (value: number) => (value / length) * 100 + '%';
  const value = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return length * clamp((e.clientX - b.left) / b.width, 0, 1);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    const offset = value(e),
      pad = (length * 9) / e.currentTarget.getBoundingClientRect().width;
    const zoomed = range.end - range.start < length * 0.99;
    const mode =
      Math.abs(offset - range.start) < pad
        ? 'start'
        : Math.abs(offset - range.end) < pad
          ? 'end'
          : zoomed && offset > range.start && offset < range.end
            ? 'move'
            : 'select';
    anchor.current = { mode, offset, original: range };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!anchor.current) return;
    const { mode, offset, original } = anchor.current,
      to = value(e);
    if (mode === 'move') {
      const delta = clamp(to - offset, -original.start, length - original.end);
      update({ start: original.start + delta, end: original.end + delta });
    } else if (mode === 'select') update(windowFor(offset, to, length));
    else if (mode === 'start') update(windowFor(to, original.end, length));
    else update(windowFor(original.start, to, length));
  };
  const release = () => {
    anchor.current = null;
  };
  return (
    <div
      className="brush"
      aria-label="拖选横向时间范围，双击恢复"
      title="拖选时间区间，双击恢复"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={() => update({ start: 0, end: length })}
    >
      {doc.spans.map((s, i) => (
        <i
          key={s.sid}
          style={{
            left: px(s.start),
            width: px(s.end - s.start),
            top: 8 + (80 * (i % 100)) / Math.min(100, doc.spans.length) + '%',
            background: tint(s.service),
          }}
        />
      ))}
      <div style={{ left: px(range.start), width: px(range.end - range.start) }}>
        <span />
        <span />
      </div>
    </div>
  );
}
function Inspector({
  span: s,
  doc,
  focus,
  close,
}: {
  span: Span;
  doc: Detail;
  focus: (value: string) => void;
  close: () => void;
}) {
  const { model, edit, trace, navigate, change } = useLab();
  const [section, set] = useState('attrs');
  const [opened, show] = useState(false);
  const duration = s.end - s.start;
  const parent = doc.spans.find((v) => v.sid === s.parent);
  const attrs = Object.entries(s.attrs);
  const replay = () => {
    change({ ...model, targets: { [s.service]: reduction(model.targets, s.service) } });
    navigate('replay', doc.trace, s.sid);
  };
  const record = () =>
    edit({
      model,
      trace: doc.trace,
      sid: s.sid,
      title: s.service + ' · ' + s.name,
      body: `${s.name} 在 ${time(s.start)} 开始，持续 ${time(duration)}。${s.self == null ? '结构异常，无法估计自身耗时。' : '自身耗时 ' + time(s.self) + '。'}\n\n待验证的假设\n`,
    });
  return (
    <aside className="span-info box">
      <div className="sub-head">
        <b>Span 详情</b>
        <Icon label="隐藏详情" icon={PanelRightClose} click={close} />
      </div>
      <div className="info-main">
        <div className="split">
          <Badge service={s.service} label />
          <SpanFlag span={s} />
        </div>
        <h3>{s.name}</h3>
        <div className="meta mono">
          {s.sid}
          <Copy text={s.sid} label="复制 Span ID" />
        </div>
        <div className="bar-card" style={swatch(s.service)}>
          <div className="split">
            <span>持续时间</span>
            <span>占整条链路</span>
          </div>
          <div className="split">
            <b>{time(duration, 2)}</b>
            <strong>{pct(duration, doc.duration)}</strong>
          </div>
          <Progress value={duration} of={doc.duration} color={tint(s.service)} />
          <div className="split">
            <span>自身耗时</span>
            <b>{time(s.self, 2)}</b>
          </div>
        </div>
        <div className="attribute-tabs">
          <button aria-pressed={section === 'attrs'} onClick={() => set('attrs')}>
            属性 <span>{attrs.length}</span>
          </button>
          <button aria-pressed={section === 'events'} onClick={() => set('events')}>
            事件 <span>{s.events.length}</span>
          </button>
          <button aria-pressed={section === 'links'} onClick={() => set('links')}>
            关联 <span>{s.links.length + (parent ? 1 : 0)}</span>
          </button>
        </div>
        {section === 'attrs' && (
          <div className="attributes">
            <dl>
              {attrs.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
              <div>
                <dt>span.kind</dt>
                <dd>{s.kind}</dd>
              </div>
              {s.version && (
                <div>
                  <dt>service.version</dt>
                  <dd>{s.version}</dd>
                </div>
              )}
            </dl>
            <button className="text" onClick={() => show(!opened)}>
              <FileText />
              {opened ? '收起 JSON' : '查看 Span JSON'}
            </button>
            {opened && <pre>{JSON.stringify(s, null, 2)}</pre>}
          </div>
        )}
        {section === 'events' && (
          <div className="event-list">
            {[
              { name: 'Span 开始', offset: s.start },
              ...s.events,
              { name: 'Span 结束', offset: s.end },
            ].map((e, i) => (
              <div key={i}>
                <i />
                <div>
                  {e.name}
                  <small>+ {time(e.offset - s.start, 2)}</small>
                </div>
              </div>
            ))}
          </div>
        )}
        {section === 'links' && (
          <div className="links">
            {parent && (
              <button onClick={() => focus(parent.sid)}>
                <GitBranch />
                <span>
                  父调用<small>{parent.name}</small>
                </span>
                <ArrowRight />
              </button>
            )}
            {s.links.map((v, i) => (
              <button
                key={i}
                onClick={() => (v.trace === doc.trace ? focus(v.sid) : trace(v.trace, v.sid))}
              >
                <Link2 />
                <span>
                  Span Link<small>{short(v.sid)}</small>
                </span>
                <ArrowRight />
              </button>
            ))}
            {!s.links.length && !parent && <p>没有关联的调用。</p>}
          </div>
        )}
      </div>
      <div className="info-foot">
        <button className="outline" onClick={record}>
          <BookMarked />
          写笔记
        </button>
        <button className="soft" onClick={replay} disabled={!doc.eligible}>
          <Activity />
          模拟加速
        </button>
      </div>
    </aside>
  );
}

function Waterfall({ doc, initial }: { doc: Detail; initial: string }) {
  const lab = useLab();
  const { space, model, edit, navigate, say } = lab;
  const [active, set] = useState(initial),
    [show, toggle] = useState(true),
    [expanded, expand] = useState(false);
  const picked = selectSpan(doc, active);
  const total = Math.max(1, doc.duration);
  const [range, setRange] = useState<Interval>({ start: 0, end: total });
  const [compact, density] = useState('normal');
  const [q, find] = useState(''),
    [search, display] = useState(false),
    [critical, filter] = useState(false);
  const [folded, fold] = useState<Set<string>>(new Set());
  const [showMobile, slide] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const parents = useMemo(() => new Set(doc.spans.map((s) => s.parent).filter(Boolean)), [doc]);
  const rows = treeRows(doc.spans, folded, q, critical);
  const length = range.end - range.start;
  const zoom = (scale: number) => setRange(zoomRange(range, scale, 0.5, total));
  const reset = () => setRange({ start: 0, end: total });
  const changed = length < total - 0.01;
  function step(to: string) {
    if (!doc.spans.some((s) => s.sid === to)) {
      say('当前链路未收录该调用');
      return;
    }
    set(to);
    toggle(true);
    find('');
    filter(false);
    fold(new Set());
    slide(true);
  }
  function select(to: string) {
    set(to);
    toggle(true);
    slide(true);
  }
  function group(id: string) {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    fold(next);
  }
  useEffect(() => {
    if (!active) return;
    const node = scroll.current?.querySelector('[aria-current="true"]');
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select'))
      )
        return;
      if (e.key === 'Escape') {
        slide(false);
        expand(false);
        display(false);
        find('');
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const index = rows.findIndex((s) => s.sid === picked.sid);
        const next = rows[clamp(index + (e.key === 'ArrowDown' ? 1 : -1), 0, rows.length - 1)];
        if (next) set(next.sid);
      }
    }
    document.addEventListener('keydown', keyboard);
    return () => document.removeEventListener('keydown', keyboard);
  });
  return (
    <div
      className={
        'trace-page ' +
        (expanded ? 'expanded ' : '') +
        (show ? '' : 'no-info ') +
        (showMobile ? 'drawer-open' : '')
      }
    >
      <div className="trace-heading">
        <div className="trace-title">
          <div className="actions">
            <h1>
              <Operation name={doc.name} />
            </h1>
            {doc.failed ? (
              <Pill tone="red">请求失败</Pill>
            ) : doc.eligible ? (
              <Pill tone="ok">
                <i />
                请求完成
              </Pill>
            ) : (
              <Pill tone="warn">结构异常</Pill>
            )}
          </div>
          <div className="meta">
            <span className="mono">{short(doc.trace)}</span>
            <Copy label="复制 Trace ID" text={doc.trace} />
            <i />
            <Clock3 />
            <span className="truncate">{stamp(doc.start, true)}</span>
            {doc.version && (
              <>
                <i />
                <Layers3 />
                <span className="truncate" title={doc.version}>
                  {doc.version}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="actions trace-actions">
          <a
            className="outline"
            href={'/api/trace/' + doc.trace + '/export' + parameters(space)}
            download
          >
            <Download />
            导出
          </a>
          <button
            className="outline"
            onClick={() => edit({ trace: doc.trace, sid: picked.sid, model, title: doc.name })}
          >
            <BookMarked />
            记笔记
          </button>
          <button
            className="primary"
            disabled={!doc.eligible}
            onClick={() => navigate('replay', doc.trace, picked.sid)}
          >
            <Activity />
            性能回放
            <ArrowRight />
          </button>
        </div>
      </div>
      {!doc.eligible && <IssueList flags={doc.flags} />}
      <div className="summary-strip box">
        <div className="summary-values">
          {(
            [
              [Timer, '总耗时', time(doc.duration, 2), 'blue'],
              [Layers3, 'Spans', doc.count, 'purple'],
              [Waypoints, '服务', doc.services.length, 'teal'],
              [AlertCircle, '错误', doc.errors, doc.errors ? 'red' : 'green'],
            ] as const
          ).map(([Symbol, label, value, tone]) => (
            <div key={label} className={'summary-value ' + tone}>
              <span>
                <Symbol />
                {label}
              </span>
              <b>{value}</b>
            </div>
          ))}
        </div>
        <div className="brush-panel">
          <div className="split">
            <span>时间导航</span>
            <small>
              {changed ? time(range.start) + ' — ' + time(range.end) : '拖动选区缩放'} ·{' '}
              {Math.round((total / length) * 10) / 10}×
            </small>
          </div>
          <Brush doc={doc} range={range} update={setRange} />
        </div>
      </div>
      <section className="trace-workspace">
        <div className="box waterfall">
          <div className="waterfall-head">
            <h2>
              <ChartGantt />
              调用瀑布
            </h2>
            {doc.eligible && <Toggle name="仅关键分支" value={critical} change={filter} />}
            <div className="actions">
              <Icon
                label="筛选调用"
                icon={ListFilter}
                pressed={search}
                click={() => {
                  display(!search);
                  find('');
                }}
              />
              <Icon
                label={folded.size ? '展开全部' : '折叠全部'}
                icon={folded.size ? ChevronsUpDown : ChevronsDownUp}
                disabled={!parents.size}
                click={() => fold(folded.size ? new Set() : new Set(parents))}
              />
              <i className="vline" />
              <Icon label="缩小时间区间" icon={ZoomOut} click={() => zoom(0.5)} disabled={!changed} />
              <Icon
                label="放大时间区间"
                icon={ZoomIn}
                click={() => zoom(2)}
                disabled={total / length >= 199}
              />
              <Icon label="恢复全部时间" icon={ScanSearch} click={reset} disabled={!changed} />
              <i className="vline" />
              <Icon
                label={expanded ? '退出大图' : '展开大图'}
                icon={expanded ? Minimize2 : Maximize2}
                click={() => expand(!expanded)}
              />
              {!show && (
                <Icon
                  label="显示 Span 详情"
                  icon={PanelRightOpen}
                  click={() => {
                    toggle(true);
                    slide(true);
                  }}
                />
              )}
            </div>
          </div>
          {search && (
            <div className="tree-filter">
              <Input
                auto
                value={q}
                name="查找调用"
                placeholder="操作名、服务名或 Span ID"
                change={find}
              />
              <Segment
                value={compact}
                choose={density}
                items={[
                  ['normal', '标准'],
                  ['dense', '紧凑', AlignLeft],
                ]}
              />
            </div>
          )}
          <div className="timeline-scroll" ref={scroll}>
            <div className={'timeline ' + compact} role="tree" aria-label="链路调用顺序">
              <div className="axis">
                <span>操作 / 服务</span>
                <div>
                  {[0, 1, 2, 3, 4].map((i) => (
                    <span key={i} style={{ left: i * 25 + '%' }}>
                      {time(range.start + (length / 4) * i)}
                    </span>
                  ))}
                </div>
                <span className="row-time">耗时</span>
              </div>
              {rows.map((s) => {
                const duration = s.end - s.start;
                const bounds = placement(s.start, s.end, range);
                const hasChildren = parents.has(s.sid);
                const chosen = s.sid === picked.sid;
                const label = `${s.name} · ${s.service} · ${time(duration, 2)}`;
                const after = bounds && bounds.left + bounds.width < 81;
                const inside = bounds && bounds.width >= 22;
                return (
                  <div
                    key={s.sid}
                    className={
                      'span-row ' +
                      (chosen ? 'picked ' : '') +
                      (s.critical ? 'hot ' : '') +
                      (s.status === 2 ? 'error' : '')
                    }
                    style={swatch(s.service)}
                    role="treeitem"
                    aria-selected={chosen}
                    aria-current={chosen}
                    aria-expanded={hasChildren ? !folded.has(s.sid) : undefined}
                    aria-level={s.depth + 1}
                  >
                    <div
                      className="tree-title"
                      style={{
                        paddingLeft:
                          'calc(var(--indent-base, 9px) + ' +
                          Math.min(s.depth, 6) +
                          ' * var(--indent-step, 13px))',
                      }}
                    >
                      {s.depth > 0 && <i className="indent" />}
                      {hasChildren ? (
                        <Icon
                          icon={folded.has(s.sid) ? ChevronRight : ChevronDown}
                          label={(folded.has(s.sid) ? '展开 ' : '折叠 ') + s.name}
                          click={() => group(s.sid)}
                        />
                      ) : (
                        <span className="indent-blank" />
                      )}
                      <button
                        className="tree-item"
                        onClick={() => select(s.sid)}
                        aria-label={label}
                        title={label}
                      >
                        <Badge service={s.service} />
                        <span className="truncate">{s.name}</span>
                        {s.status === 2 && <AlertCircle />}
                      </button>
                    </div>
                    <button
                      className="track"
                      aria-label={'定位 ' + s.name}
                      onClick={() => select(s.sid)}
                      title={label + ' · 起点 ' + time(s.start, 2)}
                    >
                      {bounds ? (
                        <span
                          className={
                            'span-bar ' +
                            (inside ? 'inside ' : after ? 'after ' : 'before ') +
                            (bounds.truncated ? 'cut' : '')
                          }
                          style={{ left: bounds.left + '%', width: bounds.width + '%' }}
                        >
                          <b>{time(duration)}</b>
                          {s.events.map((evt, i) =>
                            evt.offset > range.start && evt.offset < range.end && duration > 0 ? (
                              <i
                                key={i}
                                style={{
                                  left:
                                    clamp(
                                      ((evt.offset - Math.max(range.start, s.start)) /
                                        Math.max(
                                          0.0001,
                                          Math.min(s.end, range.end) - Math.max(range.start, s.start),
                                        )) *
                                        100,
                                      0,
                                      100,
                                    ) + '%',
                                }}
                              />
                            ) : null,
                          )}
                        </span>
                      ) : (
                        <span className="offscreen">{s.start < range.start ? '←' : '→'}</span>
                      )}
                    </button>
                    <span className="row-time">{time(duration)}</span>
                  </div>
                );
              })}
              {!rows.length && (
                <Blank
                  icon={Route}
                  title="没有匹配的调用"
                  action={
                    <button
                      className="text"
                      onClick={() => {
                        find('');
                        filter(false);
                        fold(new Set());
                      }}
                    >
                      显示全部
                    </button>
                  }
                />
              )}
            </div>
          </div>
          <div className="timeline-footer">
            <span>
              {rows.length} / {doc.count} Spans
            </span>
            <span>
              <i />
              关键分支
            </span>
            <span>
              <i />
              并行分支
            </span>
            <span>
              <i />
              事件
            </span>
            <small>↑ ↓ 切换</small>
          </div>
        </div>
        {show && (
          <>
            <button className="scrim" aria-label="返回瀑布图" onClick={() => slide(false)} />
            <Inspector
              key={picked.sid}
              span={picked}
              doc={doc}
              focus={step}
              close={() => {
                toggle(false);
                slide(false);
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}
export function TracePage() {
  const { target, space, revision, navigate } = useLab();
  const first = useQuery<Listing>(
    target.tid ? null : '/api/traces' + parameters(space) + '&limit=1',
    revision,
  );
  const tid = target.tid ?? first.value?.rows[0]?.trace;
  const detail = useQuery<Detail>(tid ? '/api/trace/' + tid + parameters(space) : null, revision);
  if (first.value && !first.value.rows.length)
    return (
      <Blank
        title="还没有收到调用链"
        icon={Database}
        action={
          <button className="primary" onClick={() => navigate('ingest')}>
            接入数据
          </button>
        }
      />
    );
  if (first.error || detail.error)
    return (
      <div className="failure">
        <Busy error={first.error ?? detail.error} retry={first.error ? first.retry : detail.retry} />
        <button className="outline" onClick={() => navigate('search')}>
          <ArrowLeft />
          全部调用链
        </button>
      </div>
    );
  if (!detail.value) return <Busy />;
  return (
    <Waterfall
      key={detail.value.trace + '-' + detail.value.count + '-' + (target.sid ?? '')}
      doc={detail.value}
      initial={target.sid ?? ''}
    />
  );
}
