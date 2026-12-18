import { useRef, useState, type DragEvent } from 'react';
import {
  ArrowRight,
  Check,
  CloudUpload,
  Database,
  Download,
  HardDrive,
  Info,
  Radio,
  Send,
  ShieldCheck,
  Terminal,
  Upload,
  Wifi,
} from 'lucide-react';
import { useQuery } from './client';
import { num, stamp, type Info as ServerInfo } from './schema';
import { Busy, Copy, Heading, Pill, Progress, useLab } from './ui';
type Receipt = { inserted: number; duplicates: number; rejected: number };
export function Intake() {
  const { space, revision, refresh, switchSpace, navigate, explain } = useLab();
  const local = useQuery<ServerInfo>('/api/info?space=local', revision);
  const box = useRef<HTMLInputElement>(null);
  const [over, drag] = useState(false),
    [busy, wait] = useState(false);
  const [result, report] = useState<Receipt>(),
    [error, show] = useState('');
  const here = location.origin + '/v1/traces';
  const curl = `curl -X POST "${here}" \\\n  -H "Content-Type: application/json" \\\n  --data-binary @example.json`;
  const env = `OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf\nOTEL_EXPORTER_OTLP_TRACES_ENDPOINT=${here}`;
  async function submit(file: File) {
    if (busy) return;
    wait(true);
    show('');
    report(undefined);
    try {
      if (file.size > 4 * 1024 * 1024) throw Error('文件超过 4 MiB 上限');
      const name = file.name.toLowerCase(),
        gzip = name.endsWith('.gz');
      const bare = name.replace(/\.gz$/, '');
      if (!/\.(json|pb|protobuf|otlp)$/.test(bare)) throw Error('请选择 .json、.pb 或对应的 .gz 文件');
      const res = await fetch('/v1/traces', {
        method: 'POST',
        headers: {
          'Content-Type': bare.endsWith('.json') ? 'application/json' : 'application/x-protobuf',
          ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
        },
        body: await file.arrayBuffer(),
      });
      if (!res.ok)
        throw Error(
          res.status === 413
            ? '数据解压后过大或超过单批次 4,096 条 Span'
            : '无法导入，请检查 OTLP 编码和内容（HTTP ' + res.status + '）',
        );
      const metric = (name: string) => Number(res.headers.get('x-spanlume-' + name));
      report({
        inserted: metric('inserted'),
        duplicates: metric('duplicates'),
        rejected: metric('rejected'),
      });
      refresh();
    } catch (e) {
      show(e instanceof Error ? e.message : '导入失败');
    } finally {
      wait(false);
    }
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    drag(false);
    if (e.dataTransfer.files.length !== 1) {
      show('每次请选择一个文件');
      return;
    }
    void submit(e.dataTransfer.files[0]);
  }
  const info = local.value;
  return (
    <main className="page">
      <Heading
        title="数据接入"
        detail="仅监听本机回环地址。上报和导入始终写入「本机采集」工作区。"
        actions={
          <button className="outline" onClick={() => explain('help')}>
            <Info />
            数据说明
          </button>
        }
      />
      <div className="notice">
        <ShieldCheck />
        <div>
          <b>导入前请先移除个人信息与密钥</b>
          <span>
            接收端只保留部分属性，服务名、操作名、事件名和笔记仍可能包含敏感内容。本机数据库未加密。
          </span>
        </div>
      </div>
      <div className="intake-grid">
        <div className="intake-left">
          <article className="box endpoint">
            <div className="sub-head">
              <h2>
                <Radio />
                OTLP / HTTP
              </h2>
              <Pill tone="ok">
                <Wifi />
                仅本机
              </Pill>
            </div>
            <div className="endpoint-body">
              <div className="endpoint-url">
                <b>POST</b>
                <code>{here}</code>
                <Copy label="复制接收地址" text={here} />
              </div>
              <h3>
                <Terminal />
                SDK 环境变量
              </h3>
              <p>在支持 OpenTelemetry 的应用中设置以下环境变量，并启用 HTTP Trace Exporter。</p>
              <div className="code">
                <pre>{env}</pre>
                <Copy text={env} label="复制环境变量" />
              </div>
              <h3>
                <Send />用 curl 发送样例
              </h3>
              <p>先下载示例并保存为 example.json。可在 Bash 中运行下方命令。</p>
              <div className="code">
                <pre>{curl}</pre>
                <Copy text={curl} label="复制 curl 示例" />
              </div>
              <a className="text" href="/api/example" download="example.json">
                <Download />
                下载合成 OTLP 示例
              </a>
            </div>
          </article>
        </div>
        <div className="intake-right">
          <article className="box intake-card">
            <div className="sub-head">
              <h2>
                <Upload />
                本机文件
              </h2>
              <Pill>单批次</Pill>
            </div>
            <div className="intake-body">
              <button
                className={'dropzone ' + (over ? 'over' : '')}
                disabled={busy}
                onDragEnter={() => drag(true)}
                onDragLeave={() => drag(false)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={drop}
                onClick={() => box.current?.click()}
              >
                <CloudUpload />
                <b>{busy ? '正在导入…' : '选择或拖放 OTLP 文件'}</b>
                <small>JSON / Protobuf / gzip · 最大 4 MiB</small>
              </button>
              <input
                ref={box}
                hidden
                type="file"
                accept=".json,.pb,.protobuf,.otlp,.gz"
                aria-label="选择本机 OTLP 文件"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void submit(f);
                }}
              />
              {error && (
                <div className="notice warn" role="alert">
                  {error}
                </div>
              )}
              {result && (
                <div className="notice" role="status">
                  <Check />
                  <span>
                    新增 {result.inserted} · 去重 {result.duplicates} · 拒收 {result.rejected}
                  </span>
                </div>
              )}
              <button
                className="text"
                onClick={() => {
                  if (space !== 'local') switchSpace('local');
                  else navigate('search');
                }}
              >
                查看本机链路
                <ArrowRight />
              </button>
            </div>
          </article>
          <article className="box intake-card">
            <div className="sub-head">
              <h2>
                <HardDrive />
                本机采集统计
              </h2>
              <IconRefresh
                run={() => {
                  refresh();
                  local.retry();
                }}
              />
            </div>
            {!info ? (
              <Busy error={local.error} retry={local.retry} />
            ) : (
              <div className="intake-body">
                <div className="split">
                  <span>已存储 Spans</span>
                  <b>
                    {num(info.inserted)} / {num(info.limits.spans)}
                  </b>
                </div>
                <Progress value={info.inserted} of={info.limits.spans} />
                <dl>
                  <div>
                    <dt>链路数</dt>
                    <dd>{num(info.count)}</dd>
                  </div>
                  <div>
                    <dt>去重 / 拒收</dt>
                    <dd>
                      {num(info.duplicates)} / {num(info.rejected)}
                    </dd>
                  </div>
                  <div>
                    <dt>最后接收</dt>
                    <dd>{info.last_write ? stamp(info.last_write, true) : '尚无记录'}</dd>
                  </div>
                </dl>
                <small>数据保留在启动时指定的 SQLite 文件中。达到上限后请使用新的数据库路径。</small>
              </div>
            )}
          </article>
        </div>
      </div>
    </main>
  );
}
function IconRefresh({ run }: { run: () => void }) {
  return (
    <button className="text" onClick={run}>
      <Database />
      刷新统计
    </button>
  );
}
