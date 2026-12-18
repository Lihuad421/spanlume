import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircuitBoard,
  Cloud,
  Copy as CopyIcon,
  CreditCard,
  Database,
  FileQuestion,
  Globe2,
  HardDrive,
  Layers3,
  LoaderCircle,
  Network,
  PackageOpen,
  Percent,
  Receipt,
  RotateCw,
  Search,
  Server,
  ShieldCheck,
  SquareStack,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  num,
  time,
  pct,
  stamp,
  short,
  issues,
  type Info,
  type Model,
  type Note,
  type Page,
  type Query,
  type Row,
  type Space,
  type Span,
} from './schema';
export type Dialog = 'commands' | 'help' | 'note' | 'source';
export type Draft = {
  note?: Note;
  trace: string;
  sid: string;
  model: Model;
  title?: string;
  body?: string;
};
export type Target = { page: Page; tid?: string; sid?: string };
export interface Lab {
  space: Space;
  info: Info;
  connected: boolean;
  revision: number;
  query: Query;
  where: string;
  model: Model;
  target: Target;
  navigate: (page: Page, tid?: string, sid?: string) => void;
  trace: (tid: string, sid?: string) => void;
  filter: (change: Partial<Query>) => void;
  switchSpace: (s: Space) => void;
  refresh: () => void;
  change: (next: Model) => void;
  explain: (d: Dialog | null) => void;
  edit: (d: Draft) => void;
  say: (s: string) => void;
}
export const Context = createContext<Lab | null>(null);
export function useLab() {
  const value = useContext(Context);
  if (!value) throw Error('分析服务尚未准备好');
  return value;
}
const colors = [
  '#3965ed',
  '#7754df',
  '#039e94',
  '#d77a24',
  '#a253c8',
  '#2367b5',
  '#d95778',
  '#1992c4',
  '#59804c',
  '#5369ab',
];
const symbols: LucideIcon[] = [
  Globe2,
  Boxes,
  HardDrive,
  Receipt,
  Database,
  CreditCard,
  ShieldCheck,
  Layers3,
  Server,
  Network,
];
const known = new Map<string, [number, LucideIcon]>([
  ['edge-gateway', [0, Globe2]],
  ['checkout-api', [1, Boxes]],
  ['inventory', [2, SquareStack]],
  ['pricing', [3, Percent]],
  ['ledger-db', [4, Database]],
  ['payments', [5, CreditCard]],
  ['risk-engine', [6, ShieldCheck]],
  ['redis', [7, HardDrive]],
  ['catalog', [8, PackageOpen]],
]);
function palette(service: string): [number, LucideIcon] {
  const fixed = known.get(service);
  if (fixed) return fixed;
  const idx =
    Math.abs([...service].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 0x811c9dc5)) %
    colors.length;
  return [
    idx,
    /db|sql|mongo/i.test(service)
      ? Database
      : /cache|redis/i.test(service)
        ? HardDrive
        : /queue|worker/i.test(service)
          ? CircuitBoard
          : /cloud/i.test(service)
            ? Cloud
            : symbols[idx],
  ];
}
export function tint(service: string) {
  return colors[palette(service)[0]];
}
export function swatch(service: string) {
  return { '--tone': tint(service) } as CSSProperties;
}
export function Badge({ service, label = false }: { service: string; label?: boolean }) {
  const Icon = palette(service)[1];
  return (
    <span className="service" style={swatch(service)}>
      <span className="sigil">
        <Icon />
      </span>
      {label && <span className="truncate">{service}</span>}
    </span>
  );
}
export function Mark() {
  return (
    <svg className="logo" viewBox="0 0 38 38" fill="none" aria-hidden>
      <defs>
        <linearGradient id="sl" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#87caff" />
          <stop offset="1" stopColor="#7375ff" />
        </linearGradient>
      </defs>
      <path d="M10 4h24l-7.5 8H2.5z" fill="#9fceff" />
      <path d="M12.5 15h24L29 23H5z" fill="url(#sl)" />
      <path d="M9 26h24l-7.5 8h-24z" fill="#647bfd" />
      <path d="m9 12 7.5-8H24l-7.5 8zm4 11 7.5-8H28l-7.5 8z" fill="#fff" opacity=".25" />
    </svg>
  );
}
export function Icon({
  icon: Symbol,
  label,
  click,
  pressed,
  disabled,
  className = '',
  children,
}: {
  icon: LucideIcon;
  label: string;
  click: () => void;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className={'icon ' + className}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={click}
    >
      <Symbol />
      {children}
    </button>
  );
}
export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'blue' | 'ok' | 'warn' | 'red' | 'purple';
}) {
  return <span className={'pill ' + tone}>{children}</span>;
}
export function Status({ row }: { row: Row }) {
  return !row.eligible ? (
    <Pill tone="warn">结构异常</Pill>
  ) : row.failed ? (
    <Pill tone="red">请求失败</Pill>
  ) : row.errors ? (
    <Pill tone="warn">{row.errors} 个错误</Pill>
  ) : (
    <Pill tone="ok">正常</Pill>
  );
}
export function Operation({ name }: { name: string }) {
  const chunks = name.split(' '),
    verb =
      /^(GET|POST|PUT|DELETE|PATCH|HEAD)$/.test(chunks[0]) && chunks.length > 1 ? chunks.shift() : '';
  return (
    <span className="operation" title={name}>
      {verb && <b data-verb={verb}>{verb}</b>}
      <span className="truncate">{chunks.join(' ')}</span>
    </span>
  );
}
export function SpanFlag({ span }: { span: Span }) {
  const value = span.status;
  return (
    <Pill tone={value === 2 ? 'red' : value ? 'ok' : 'neutral'}>
      {value === 2 ? 'ERROR' : value ? 'OK' : 'UNSET'}
    </Pill>
  );
}
export function Copy({ text, label = '复制' }: { text: string; label?: string }) {
  const { say } = useLab();
  const [done, mark] = useState(false);
  return (
    <Icon
      label={label}
      icon={done ? Check : CopyIcon}
      click={async () => {
        try {
          await navigator.clipboard.writeText(text);
          mark(true);
          window.setTimeout(() => mark(false), 1600);
        } catch {
          say('剪贴板不可用，请选中文字复制');
        }
      }}
    />
  );
}
export function Modal({
  title,
  icon: Symbol,
  wide,
  children,
  close,
}: {
  title: string;
  icon: LucideIcon;
  wide?: boolean;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-labelledby={id}
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) {
          const b = ref.current.getBoundingClientRect();
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close();
        }
      }}
    >
      <div className="modal-head">
        <Symbol />
        <h2 id={id}>{title}</h2>
        <Icon icon={X} label="关闭对话框" click={close} />
      </div>
      <div className="modal-content">{children}</div>
    </dialog>
  );
}
export function Busy({
  error,
  retry,
  children,
}: {
  error?: string;
  retry?: () => void;
  children?: ReactNode;
}) {
  return (
    <section className="busy" role={error ? 'alert' : 'status'}>
      {error ? (
        <>
          <AlertTriangle />
          <p>{error}</p>
          {retry && (
            <button className="outline" onClick={retry}>
              <RotateCw />
              重试
            </button>
          )}
        </>
      ) : (
        <>
          <LoaderCircle className="spin" />
          {children ?? '载入分析结果…'}
        </>
      )}
    </section>
  );
}
export function Blank({
  icon: Symbol = FileQuestion,
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="blank">
      <div>
        <Symbol />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </section>
  );
}
export function Select({
  name,
  icon: Symbol,
  value,
  choose,
  children,
}: {
  name: string;
  icon?: LucideIcon;
  value: string | number;
  choose: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className={'select ' + (Symbol ? 'with-icon' : '')}>
      {Symbol && <Symbol />}
      <select aria-label={name} value={value} onChange={(e) => choose(e.target.value)}>
        {children}
      </select>
      <ChevronDown />
    </label>
  );
}
export function Toggle({
  name,
  value,
  change,
}: {
  name: string;
  value: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <button
      role="switch"
      type="button"
      className="switch"
      aria-checked={value}
      onClick={() => change(!value)}
    >
      <i />
      {name}
    </button>
  );
}
export function Input({
  name,
  value,
  change,
  placeholder,
  auto = false,
}: {
  name: string;
  value: string;
  change: (s: string) => void;
  placeholder?: string;
  auto?: boolean;
}) {
  return (
    <label className="find">
      <Search />
      <input
        autoFocus={auto}
        autoComplete="off"
        aria-label={name}
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder ?? name}
        maxLength={125}
      />
      {value && <Icon icon={X} label={'清除' + name} click={() => change('')} />}
    </label>
  );
}
export function IssueList({ flags }: { flags: string[] }) {
  return (
    <div className="notice warn">
      <AlertTriangle />
      <div>
        <b>此链路仅可查看</b>
        <span>{flags.map((k) => issues[k] || k).join(' · ')}。回放已排除此样本。</span>
      </div>
    </div>
  );
}
export function Heading({
  title,
  detail,
  actions,
}: {
  title: string;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}
export function Pager({
  total,
  size,
  page,
  on,
}: {
  total: number;
  size: number;
  page: number;
  on: (n: number) => void;
}) {
  const max = Math.max(1, Math.ceil(total / size));
  return (
    <footer className="pager">
      <span>共 {num(total)} 条</span>
      <Icon icon={ChevronLeft} label="上一页" disabled={!page} click={() => on(page - 1)} />
      {page + 1} / {max}
      <Icon icon={ChevronRight} label="下一页" disabled={page + 1 >= max} click={() => on(page + 1)} />
    </footer>
  );
}
export function Segment({
  items,
  value,
  choose,
}: {
  items: [string, string, LucideIcon?][];
  value: string;
  choose: (n: string) => void;
}) {
  return (
    <div className="segment">
      {items.map(([v, label, Symbol]) => (
        <button type="button" key={v} aria-pressed={v === value} onClick={() => choose(v)}>
          {Symbol && <Symbol />}
          {label}
        </button>
      ))}
    </div>
  );
}
export function SampleSize({ sample, matched }: { sample: number; matched: number }) {
  return (
    <span className="sample">
      <Activity />
      {sample < matched ? `最近 ${num(sample)} / ${num(matched)} 条` : `${num(sample)} 条样本`}
    </span>
  );
}
export function Progress({ value, of = 100, color }: { value: number; of?: number; color?: string }) {
  return (
    <span className="progress" title={pct(value, of)}>
      <i
        style={{
          width: of ? Math.min(100, Math.max(0, (100 * value) / of)) + '%' : '0',
          background: color,
        }}
      />
    </span>
  );
}
export function Back({ click, children }: { click: () => void; children: ReactNode }) {
  return (
    <button className="text" onClick={click}>
      <ArrowLeft />
      {children}
    </button>
  );
}
export function TraceTable({ rows }: { rows: Row[] }) {
  const { trace } = useLab();
  const max = Math.max(1, ...rows.map((r) => r.duration));
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>入口操作</th>
            <th>Trace ID</th>
            <th>状态</th>
            <th>版本</th>
            <th>服务 / Span</th>
            <th>总耗时</th>
            <th>开始时间</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.trace}>
              <td>
                <button className="row-action" onClick={() => trace(r.trace)}>
                  <Badge service={r.service} />
                  <Operation name={r.name} />
                </button>
              </td>
              <td>
                <button className="mono muted" onClick={() => trace(r.trace)}>
                  {short(r.trace)}
                </button>
              </td>
              <td>
                <Status row={r} />
              </td>
              <td>{r.version || '—'}</td>
              <td>
                {r.services.length} / {r.count}
              </td>
              <td>
                <div className="data-bar">
                  <Progress value={r.duration} of={max} color={r.failed ? '#db6473' : undefined} />
                  <b>{time(r.duration)}</b>
                </div>
              </td>
              <td title={stamp(r.start, true)}>{stamp(r.start)}</td>
              <td>
                <Icon label={'打开 ' + r.trace} icon={ArrowRight} click={() => trace(r.trace)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
