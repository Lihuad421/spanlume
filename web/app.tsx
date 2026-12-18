import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  BookMarked,
  Boxes,
  ChartGantt,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleHelp,
  Command,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  HardDrive,
  Layers3,
  Menu,
  Network,
  Radio,
  RefreshCw,
  Search,
  Server,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useQuery, useStream } from './client';
import {
  baseline,
  empty,
  parameters,
  short,
  time,
  type Space,
  type Query,
  type Page,
  type Info,
  type Listing,
  type Model,
} from './schema';
import {
  Busy,
  Context,
  Icon,
  Input,
  Mark,
  Modal,
  Operation,
  Pill,
  Status,
  useLab,
  type Lab,
  type Target,
  type Dialog,
  type Draft,
} from './ui';
import { TracePage } from './Waterfall';
import { Dashboard, SearchPage } from './Overview';
import { Topology } from './Topology';
import { ReplayPage } from './Replay';
import { Intake } from './Ingest';
import { Notes, WriteNote } from './Notes';

const menus: [Page, string, LucideIcon][] = [
  ['overview', '观测总览', ChartNoAxesCombined],
  ['search', '链路检索', Search],
  ['detail', '调用瀑布', ChartGantt],
  ['topology', '服务拓扑', Network],
  ['replay', '性能回放', Activity],
  ['notes', '调查笔记', BookMarked],
  ['ingest', '数据接入', ArrowDownToLine],
];
const names = Object.fromEntries(menus.map(([key, label]) => [key, label]));
type LocationState = { space: Space; target: Target };
function read(): LocationState {
  const [scope, item, tid, sid] = location.hash.replace(/^#\/?/, '').split('/');
  const page = menus.find(([key]) => key === item)?.[0] ?? 'detail';
  const space = scope === 'local' ? 'local' : 'demo';
  return {
    space,
    target: {
      page,
      tid: /^[a-f0-9]{32}$/.test(tid) ? tid : undefined,
      sid: /^[a-f0-9]{16}$/.test(sid) ? sid : undefined,
    },
  };
}
function address({ space, target: { page, tid, sid } }: LocationState) {
  return '#/' + [space, page, tid, sid].filter(Boolean).join('/');
}
function Sidebar({
  shortRail,
  collapse,
  close,
}: {
  shortRail: boolean;
  collapse: () => void;
  close: () => void;
}) {
  const { space, switchSpace, target, navigate, explain, connected, info } = useLab();
  const [menu, open] = useState(false);
  const item = ([key, label, Symbol]: (typeof menus)[number]) => (
    <button
      key={key}
      title={label}
      aria-label={label}
      aria-current={target.page === key ? 'page' : undefined}
      onClick={() => {
        navigate(key);
        close();
      }}
    >
      <Symbol />
      <span>{label}</span>
      {target.page === key && <i />}
    </button>
  );
  return (
    <aside className="sidebar">
      <div className="brand">
        <Mark />
        <b>Spanlume</b>
        <Icon icon={X} label="关闭侧栏" className="mobile" click={close} />
      </div>
      <div
        className="spaces"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) open(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') open(false);
        }}
      >
        <button
          className="workspace-switch"
          title="切换工作区"
          aria-label="切换工作区"
          onClick={() => open(!menu)}
        >
          <span className="workspace-glyph">{space === 'demo' ? <Boxes /> : <HardDrive />}</span>
          <span>
            {space === 'demo' ? 'Atlas Store' : '本机采集'}
            <small>{space === 'demo' ? '合成演示数据' : 'OTLP / HTTP'}</small>
          </span>
          <ChevronDown />
        </button>
        {menu && (
          <div className="space-menu box">
            <small>工作区</small>
            {info.demo && (
              <button
                onClick={() => {
                  open(false);
                  switchSpace('demo');
                  close();
                }}
              >
                <Boxes />
                Atlas Store{space === 'demo' && <Check />}
              </button>
            )}
            <button
              onClick={() => {
                open(false);
                switchSpace('local');
                close();
              }}
            >
              <HardDrive />
              本机采集{space === 'local' && <Check />}
            </button>
          </div>
        )}
      </div>
      <nav>
        <span>观测</span>
        {menus.slice(0, 4).map(item)}
        <span>分析</span>
        {menus.slice(4, 6).map(item)}
        <span>连接</span>
        {menus.slice(6).map(item)}
      </nav>
      <div className="sidebar-bottom">
        <button
          onClick={() => {
            explain('help');
            close();
          }}
          title="使用指南"
          aria-label="使用指南"
        >
          <CircleHelp />
          <span>使用指南</span>
        </button>
        <button
          onClick={collapse}
          title={shortRail ? '展开侧栏' : '收起侧栏'}
          aria-label={shortRail ? '展开侧栏' : '收起侧栏'}
          className="collapse"
        >
          {shortRail ? <ChevronsRight /> : <ChevronsLeft />}
          <span>{shortRail ? '展开侧栏' : '收起侧栏'}</span>
        </button>
        <div className="health" title={connected ? '实时连接已建立' : '等待本机连接'}>
          <span className={'led ' + (connected ? '' : 'off')} />
          <div>
            {connected ? '本机已连接' : '连接恢复中'}
            <small>v{info.version}</small>
          </div>
        </div>
      </div>
    </aside>
  );
}
function Topbar({ open }: { open: () => void }) {
  const { target, space, refresh, explain, info, connected } = useLab();
  return (
    <header className="topbar">
      <Icon icon={Menu} label="打开侧栏" className="mobile" click={open} />
      <div className="breadcrumbs">
        <FolderKanban />
        <span>{space === 'demo' ? 'Atlas Store' : '本机采集'}</span>
        <ChevronRight />
        <b>{names[target.page]}</b>
        {target.tid && (
          <>
            <ChevronRight />
            <span className="mono">{short(target.tid)}</span>
          </>
        )}
      </div>
      <div className="actions">
        <button className="cmd" onClick={() => explain('commands')} aria-label="快捷搜索">
          <Search />
          <span>搜索或跳转</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button
          className="stream"
          title={'当前共 ' + info.count + ' 条链路，点击查看数据来源'}
          onClick={() => explain('source')}
        >
          <span className={'led ' + (connected ? '' : 'off')} />
          {space === 'demo' ? '演示数据' : connected ? '实时接收' : '重连中'}
        </button>
        <i className="vline" />
        <Icon icon={RefreshCw} label="刷新数据" click={refresh} />
        <Icon icon={CircleHelp} label="帮助" click={() => explain('help')} />
      </div>
    </header>
  );
}
function Help() {
  const { explain } = useLab();
  return (
    <Modal title="读懂 Spanlume" icon={CircleHelp} wide close={() => explain(null)}>
      <div className="guide">
        <h3>
          <ChartGantt />
          从一条慢请求开始
        </h3>
        <p>
          选择有色时间条查看 Span 属性、事件或关联项。拖动时间导航选取区间，双击恢复。方向键 ↑ 和 ↓
          切换调用，Ctrl / ⌘ + K 打开搜索。彩色实条是按观测结束时间选出的关键分支。浅色条是并行分支。
        </p>
        <h3>
          <Waypoints />
          并行组与自身耗时
        </h3>
        <p>
          每个父调用把相互重叠的直接子调用合并成组。自身耗时等于父耗时减去子区间并集。每组最晚结束的分支决定完成时间；同一时刻结束时先选更早启动的分支，再按
          ID 排序。关键分支自身耗时与未归属的启动偏移之和等于根耗时。自身耗时也可能包含未观测的等待。
        </p>
        <h3>
          <FlaskConical />
          回放是一项敏感性分析
        </h3>
        <p>
          将目标服务的自身耗时缩短指定比例，保持组内各分支相对起点。允许提前时，上一组完成得更早可以提前下一组。固定启动时，组在父调用内不早于观测时刻启动。即使父节点整体前移，子节点仍可跟随。
        </p>
        <p>
          这两种估计都假定父调用等待所有同步子调用。没有因果信息可确认真正的依赖、资源争抢、异步等待或重试变化。缺失父节点、循环、多根、跨界、过深、标记为异步的特定边等会排除整条链路。请用负载测试验证推断。
        </p>
        <h3>
          <Layers3 />
          抽样口径
        </h3>
        <p>
          批量回放、总览和服务图按筛选后最新的完整 Trace 分组读取，最多 480 条或 10,000 个
          Span，先达到者为准。统计从筛选到的最近样本开始，不代表所有流量。P95 取升序中第 ⌈0.95 × 样本数⌉
          项。含错误表示任意 Span 报错，请求失败只统计根调用。
        </p>
        <h3>
          <AlertTriangle />
          数据边界
        </h3>
        <p>
          请在可信设备上运行。HTTP
          接收器仅绑定本机，无用户鉴权。其他本机进程仍可访问。操作名、部分属性、事件名和调查笔记可能包含敏感信息，请先清理源数据，再导入或分享。存储在指定的
          SQLite 中，移除或迁移数据前需先关闭程序并保留必要备份。
        </p>
        <a className="text" target="_blank" rel="noreferrer" href="/assets/licenses.txt">
          <FileText />
          第三方许可与开源声明
          <ArrowUpRight />
        </a>
      </div>
    </Modal>
  );
}
function Sources() {
  const { space, info, connected, explain, navigate } = useLab();
  return (
    <Modal title="数据来源" icon={Database} close={() => explain(null)}>
      <div className="split">
        <h2>{space === 'demo' ? 'Atlas Store · 合成演示' : '本机采集'}</h2>
        <Pill tone={connected ? 'ok' : 'warn'}>
          <Radio />
          {connected ? '实时连接正常' : '正在重新连接'}
        </Pill>
      </div>
      <dl className="source-list">
        <div>
          <dt>链路数</dt>
          <dd>{info.count}</dd>
        </div>
        <div>
          <dt>Span 数</dt>
          <dd>{info.inserted}</dd>
        </div>
        <div>
          <dt>可回放链路</dt>
          <dd>{info.eligible}</dd>
        </div>
        <div>
          <dt>服务数</dt>
          <dd>{info.services.length}</dd>
        </div>
      </dl>
      <p>
        {space === 'demo'
          ? '示例为固定种子生成的电商结账与商品查询请求。切换到「本机采集」查看实际导入的数据。'
          : '仅包含本机接收的调用数据。刷新订阅只传输版本号，不发送链路内容。'}
      </p>
      <div className="form-actions">
        <button className="primary" onClick={() => navigate('ingest')}>
          <Server />
          查看接入方式
        </button>
      </div>
    </Modal>
  );
}
function Commands() {
  const { explain, navigate, trace, space, revision } = useLab();
  const [q, find] = useState('');
  const reply = useQuery<Listing>(
    '/api/traces' + parameters(space, { ...empty, q }) + '&limit=5',
    revision,
    undefined,
    120,
  );
  const matches = menus.filter(([key, label]) =>
    (label + ' ' + key).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <Modal icon={Command} title="搜索与跳转" close={() => explain(null)}>
      <div
        className="commands"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
            if (matches.length) navigate(matches[0][0]);
            else if (reply.value?.rows[0]) trace(reply.value.rows[0].trace);
          }
        }}
      >
        <Input name="搜索功能或调用链" auto value={q} change={find} />
        {matches.length > 0 && <small>前往页面</small>}
        {matches.map(([p, label, Symbol]) => (
          <button key={p} onClick={() => navigate(p)}>
            <Symbol />
            {label}
            <ChevronRight />
          </button>
        ))}
        <small>匹配的最近链路</small>
        {reply.value?.rows.map((r) => (
          <button key={r.trace} onClick={() => trace(r.trace)}>
            <Operation name={r.name} />
            <Status row={r} />
            <b>{time(r.duration)}</b>
          </button>
        ))}
        {reply.value?.rows.length === 0 && <p>没有找到链路。</p>}
      </div>
    </Modal>
  );
}
function App() {
  const [locationState, move] = useState(read);
  const { target, space } = locationState;
  const [revision, tick] = useState(0);
  const refresh = () => tick((v) => v + 1);
  const [query, set] = useState<Query>({ ...empty });
  const [model, change] = useState<Model>(() => baseline(space));
  const [dialog, explain] = useState<Dialog | null>(null),
    [draft, record] = useState<Draft>();
  const [rail, compact] = useState(false),
    [open, show] = useState(false);
  const [toast, tell] = useState('');
  const timer = useRef<number>(0),
    workspace = useRef<HTMLDivElement>(null);
  const info = useQuery<Info>('/api/info' + parameters(space), revision);
  const connected = useStream(space, refresh);
  const [lastTrace, remember] = useState<Target>();
  const say = (s: string) => {
    tell(s);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => tell(''), 3100);
  };
  const reset = (s: Space) => {
    change(baseline(s));
    set({ ...empty });
    remember(undefined);
  };
  function enter(next: LocationState, replace = false) {
    if (space !== next.space) reset(next.space);
    const url = address(next);
    if (location.hash !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
    move(next);
    explain(null);
    show(false);
    if (next.target.page === 'detail') remember(next.target);
  }
  const navigate = (page: Page, tid?: string, sid?: string) =>
    enter({ space, target: page === 'detail' && !tid && lastTrace ? lastTrace : { page, tid, sid } });
  const switchSpace = (next: Space) =>
    enter({ space: next, target: { page: next === 'local' ? 'search' : 'detail' } });
  useEffect(() => {
    const handler = () => {
      const next = read();
      if (next.space !== space) reset(next.space);
      move(next);
      explain(null);
      show(false);
    };
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [space]);
  useEffect(() => {
    if (info.value && space === 'demo' && !info.value.demo)
      enter({ space: 'local', target: { page: 'ingest' } }, true);
  }, [info.value?.demo, space]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (dialog || e.isComposing) return;
      if (e.key === 'Escape') show(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        explain('commands');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [dialog]);
  useEffect(() => {
    document.title = names[target.page] + ' · Spanlume';
    workspace.current?.scrollTo({ top: 0, left: 0 });
  }, [target.page, target.tid, space]);
  if (!info.value)
    return (
      <div className="boot">
        <Mark />
        <h1>Spanlume</h1>
        <Busy error={info.error} retry={info.retry} />
      </div>
    );
  const lab: Lab = {
    space,
    info: info.value,
    connected,
    query,
    target,
    model,
    revision,
    refresh,
    explain,
    where: parameters(space, query),
    edit: (value) => {
      record(value);
      explain('note');
    },
    trace: (tid, sid) => navigate('detail', tid, sid),
    filter: (partial) => set((prior) => ({ ...prior, ...partial })),
    change,
    say,
    navigate,
    switchSpace,
  };
  const pages = {
    detail: TracePage,
    overview: Dashboard,
    search: SearchPage,
    topology: Topology,
    replay: ReplayPage,
    ingest: Intake,
    notes: Notes,
  };
  const Current = pages[target.page];
  return (
    <Context.Provider value={lab}>
      <div className={'shell ' + (rail ? 'slim ' : '') + (open ? 'open' : '')}>
        <Sidebar shortRail={rail} close={() => show(false)} collapse={() => compact(!rail)} />
        {open && <button className="shade" aria-label="隐藏侧边导航" onClick={() => show(false)} />}
        <div className="desktop">
          <Topbar open={() => show(true)} />
          <div className="workspace" ref={workspace}>
            <Current key={space} />
          </div>
        </div>
      </div>
      {dialog === 'commands' ? (
        <Commands />
      ) : dialog === 'help' ? (
        <Help />
      ) : dialog === 'source' ? (
        <Sources />
      ) : dialog === 'note' && draft ? (
        <WriteNote draft={draft} />
      ) : null}
      {toast && (
        <div className="toast" role="status">
          <Check />
          {toast}
          <Icon icon={X} label="关闭提示" click={() => tell('')} />
        </div>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById('app')!).render(<App />);
