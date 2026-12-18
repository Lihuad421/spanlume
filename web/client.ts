import { useEffect, useRef, useState } from 'react';
import type { Space } from './schema';

export class HttpFailure extends Error {
  constructor(
    public code: number,
    public latest?: number,
  ) {
    super(
      (
        {
          404: '这条记录不在当前工作区',
          409: '此笔记已更新',
          413: '文件超过大小限制',
          415: '不支持此文件类型',
          422: '请检查输入条件',
          503: '存储暂时繁忙，请稍后再试',
        } as Record<number, string>
      )[code] ?? '服务请求失败 (' + code + ')',
    );
  }
}
export async function request<T>(url: string, model?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: model === undefined ? 'GET' : 'POST',
    headers: model === undefined ? {} : { 'Content-Type': 'application/json' },
    body: model === undefined ? undefined : JSON.stringify(model),
    signal,
  });
  if (!response.ok)
    throw new HttpFailure(response.status, (await response.json().catch(() => ({}))).latest);
  return (await response.json()) as T;
}
export function message(e: unknown) {
  return e instanceof HttpFailure ? e.message : '无法连接到本机服务，请确认 Spanlume 仍在运行';
}
export function useQuery<T>(url: string | null, version: number, body?: unknown, delay = 0) {
  const encoded = body === undefined ? '' : JSON.stringify(body);
  const key = JSON.stringify([url, encoded]);
  const [result, set] = useState<{ key: string; version: number; value?: T; error?: string }>();
  const [refresh, bump] = useState(0);
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    const id = window.setTimeout(async () => {
      try {
        const value = await request<T>(url, encoded ? JSON.parse(encoded) : undefined, abort.signal);
        if (!abort.signal.aborted) set({ key, version, value });
      } catch (err) {
        if (!abort.signal.aborted) set({ key, error: message(err), version });
      }
    }, delay);
    return () => {
      window.clearTimeout(id);
      abort.abort();
    };
  }, [key, url, encoded, version, refresh, delay]);
  return {
    value: key === result?.key ? result.value : undefined,
    previous: result?.value,
    loading: !!url && (key !== result?.key || version !== result.version),
    error: key === result?.key ? result.error : undefined,
    retry: () => {
      set(undefined);
      bump((n) => n + 1);
    },
  };
}
export function useStream(space: Space, refresh: () => void) {
  const [connected, report] = useState(false);
  const route = useRef(refresh);
  route.current = refresh;
  useEffect(() => {
    let stream: EventSource | null = null,
      last = 0;
    function open() {
      stream?.close();
      if (document.visibilityState === 'hidden') {
        report(false);
        return;
      }
      stream = new EventSource('/api/events?space=' + space + '&after=' + last);
      stream.onopen = () => report(true);
      stream.onerror = () => report(false);
      stream.addEventListener('revision', (e) => {
        last = Number((e as MessageEvent).data);
        route.current();
      });
    }
    open();
    document.addEventListener('visibilitychange', open);
    return () => {
      stream?.close();
      document.removeEventListener('visibilitychange', open);
    };
  }, [space]);
  return connected;
}
export function useDelayed<T>(value: T, delay: number) {
  const [state, set] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => set(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return state;
}
