import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  BookMarked,
  Check,
  Clock3,
  Copy,
  Download,
  FilePenLine,
  History,
  ListFilter,
  NotebookPen,
  Plus,
  Save,
  StickyNote,
  TriangleAlert,
} from 'lucide-react';
import { HttpFailure, request, useQuery } from './client';
import { download, parameters, short, stamp, time, type Model, type Note } from './schema';
import { Blank, Busy, Heading, Icon, Input, Modal, Pill, Select, useLab, type Draft } from './ui';

const labels = { open: '待验证', verified: '已验证', closed: '已归档' };
const tones = { open: 'warn', verified: 'ok', closed: 'neutral' } as const;
function simulation(model: Model) {
  return [
    model.policy === 'compact' ? '允许提前' : '固定启动',
    '目标 ' + time(model.slo),
    ...Object.entries(model.targets).map(([s, v]) => s + ' −' + v + '%'),
  ].join(' · ');
}
function plain(note: Note) {
  return [
    note.title,
    '='.repeat(22),
    '',
    stamp(note.updated, true) + ' · ' + labels[note.state] + ' · r' + note.revision,
    'Trace ID  ' + note.trace,
    'Span ID   ' + (note.sid || '—'),
    simulation(note),
    '',
    note.body,
  ].join('\n');
}
export function WriteNote({ draft }: { draft: Draft }) {
  const { space, explain, refresh, say, navigate } = useLab();
  const [title, set] = useState((draft.note?.title ?? draft.title ?? '').slice(0, 100)),
    [body, type] = useState(draft.note?.body ?? draft.body ?? '');
  const [state, status] = useState<Note['state']>(draft.note?.state ?? 'open');
  const [busy, wait] = useState(false),
    [error, show] = useState(''),
    [conflict, changed] = useState(false);
  const [leaving, ask] = useState(false);
  const dirty =
    title !== (draft.note?.title ?? draft.title ?? '').slice(0, 100) ||
    body !== (draft.note?.body ?? draft.body ?? '') ||
    state !== (draft.note?.state ?? 'open');
  const close = () => {
    if (dirty && !leaving) {
      ask(true);
      return;
    }
    if (!busy) explain(null);
  };
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim() || !body.trim() || busy) return;
    wait(true);
    const id = conflict ? null : draft.note?.id;
    try {
      await request<Note>(
        '/api/trace/' + draft.trace + '/notes' + parameters(space) + (id ? '&note_id=' + id : ''),
        {
          ...draft.model,
          title,
          body,
          state,
          sid: draft.sid,
          revision: id ? draft.note?.revision : 0,
        },
      );
      refresh();
      explain(null);
      navigate('notes');
      say(id ? '已保存新版本' : '已创建调查笔记');
    } catch (err) {
      if (err instanceof HttpFailure && err.code === 409) {
        changed(true);
        show('已有更新的 r' + err.latest + ' 版本。你可以把本次编辑另存为独立副本。');
      } else show(err instanceof HttpFailure ? err.message : '保存失败，请检查本机服务');
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title={draft.note ? '编辑调查笔记' : '新建调查笔记'} icon={NotebookPen} close={close}>
      <form onSubmit={save} className="write">
        <div className="note-ref">
          <span className="mono">
            {short(draft.trace)}
            {draft.sid ? ' / ' + short(draft.sid) : ''}
          </span>
          <small>{simulation(draft.model)}</small>
        </div>
        <label className="field">
          标题
          <input
            required
            value={title}
            autoFocus
            maxLength={100}
            onChange={(e) => set(e.target.value)}
            placeholder="本次排查的主题"
          />
        </label>
        <label className="field">
          观测、假设与验证
          <textarea
            required
            value={body}
            maxLength={6000}
            onChange={(e) => type(e.target.value)}
            rows={8}
            placeholder="记录现象、待验证的原因和下一次实验…"
          />
        </label>
        <div className="split">
          <Select name="笔记状态" value={state} choose={(s) => status(s as Note['state'])}>
            {Object.entries(labels).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
          <small>{body.length} / 6000</small>
        </div>
        {error && (
          <p className="notice warn" role="alert">
            <TriangleAlert />
            {error}
          </p>
        )}
        {leaving && (
          <p className="notice warn">
            <TriangleAlert />
            再次关闭将放弃尚未保存的修改。
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="outline" disabled={busy} onClick={close}>
            {leaving ? '放弃修改' : '取消'}
          </button>
          <button type="submit" disabled={!title.trim() || !body.trim() || busy} className="primary">
            {conflict ? <Copy /> : <Save />}
            {conflict ? '另存副本' : '保存笔记'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Notes() {
  const { space, revision, trace, navigate, change, edit } = useLab();
  const [selected, focus] = useState(''),
    [version, pick] = useState<number | null>(null);
  const [q, find] = useState(''),
    [state, filter] = useState('all');
  const list = useQuery<Note[]>('/api/notes' + parameters(space), revision);
  const matches = list.value?.filter(
    (n) =>
      (state === 'all' || state === n.state) &&
      [n.title, n.body, n.trace, n.sid].join(' ').toLowerCase().includes(q.toLowerCase()),
  );
  const latest = matches?.find((n) => n.id === selected) ?? matches?.[0];
  const history = useQuery<Note[]>(
    latest ? '/api/notes' + parameters(space) + '&note_id=' + latest.id : null,
    revision,
  );
  const note = history.value?.find((n) => n.revision === version) ?? latest;
  const current = note?.revision === latest?.revision;
  useEffect(() => {
    pick(null);
  }, [latest?.id, latest?.revision]);
  return (
    <main className="page">
      <Heading
        title="调查笔记"
        detail="将排查记录与原始调用、回放参数和版本关联。本机保留全部修订。"
        actions={
          <button className="primary" onClick={() => navigate('search')}>
            <Plus />
            选择链路记录
          </button>
        }
      />
      <div className="filters">
        <Input name="搜索笔记" value={q} change={find} />
        <Select icon={ListFilter} name="笔记状态" value={state} choose={filter}>
          <option value="all">所有状态</option>
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
        <small>最多显示最近 200 条</small>
      </div>
      {!list.value ? (
        <Busy error={list.error} retry={list.retry} />
      ) : !note || !latest ? (
        <Blank
          title={list.value.length ? '没有符合筛选条件的笔记' : '开始一份调查记录'}
          icon={BookMarked}
          action={
            <button className="soft" onClick={() => navigate('detail')}>
              打开调用链
              <ArrowRight />
            </button>
          }
        >
          在瀑布图选中慢调用，点「写笔记」。保存的参数可随时带回性能回放。
        </Blank>
      ) : (
        <div className="notebook">
          <div className="note-list box">
            {matches?.map((n) => (
              <button
                className="note-item"
                aria-pressed={n.id === latest.id}
                key={n.id}
                onClick={() => focus(n.id)}
              >
                <span className="split">
                  <Pill tone={tones[n.state]}>{labels[n.state]}</Pill>
                  <small>r{n.revision}</small>
                </span>
                <strong>{n.title}</strong>
                <span className="truncate">{n.body}</span>
                <small>
                  <Clock3 />
                  {stamp(n.updated, true)}
                </small>
              </button>
            ))}
          </div>
          <article className="note-paper box">
            <div className="sub-head">
              <h2>
                <StickyNote />
                调查记录
              </h2>
              <div className="actions">
                {history.value && (
                  <Select icon={History} name="历史版本" value={note.revision} choose={(n) => pick(+n)}>
                    {history.value.map((n) => (
                      <option key={n.revision} value={n.revision}>
                        r{n.revision} {n.revision === latest.revision ? '当前' : '历史'}
                      </option>
                    ))}
                  </Select>
                )}
                <Icon
                  label="导出纯文本"
                  icon={Download}
                  click={() =>
                    download(
                      'spanlume-' + note.id.slice(0, 8) + '-r' + note.revision + '.txt',
                      plain(note),
                    )
                  }
                />
                <button
                  className="outline"
                  onClick={() =>
                    edit({
                      trace: note.trace,
                      sid: note.sid,
                      note: { ...note, revision: latest.revision },
                      model: { policy: note.policy, targets: note.targets, slo: note.slo },
                    })
                  }
                >
                  <FilePenLine />
                  {current ? '编辑' : '从此版本续写'}
                </button>
              </div>
            </div>
            <div className="paper-body">
              <Pill tone={tones[note.state]}>
                {note.state === 'verified' && <Check />}
                {labels[note.state]}
              </Pill>
              <h1>{note.title}</h1>
              <small>修订于 {stamp(note.updated, true)}</small>
              <p>{note.body}</p>
              <div className="note-ref">
                <button className="text mono" onClick={() => trace(note.trace, note.sid)}>
                  Trace {short(note.trace)}
                  {note.sid ? ' · ' + short(note.sid) : ''}
                  <ArrowRight />
                </button>
                <small>{simulation(note)}</small>
                <button
                  className="soft"
                  onClick={() => {
                    change({ targets: note.targets, policy: note.policy, slo: note.slo });
                    navigate('replay', note.trace, note.sid);
                  }}
                >
                  <Activity />
                  恢复回放参数
                </button>
              </div>
            </div>
          </article>
        </div>
      )}
    </main>
  );
}
