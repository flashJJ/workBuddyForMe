'use client';

import * as React from 'react';
import type { WorkSignalSnapshot } from '@wbfm/shared';
import { API } from '@/lib/api/endpoints';

export interface WorkSignalState {
  snapshot: WorkSignalSnapshot | null;
  connected: boolean;
}

const DISABLED_STATE: WorkSignalState = { snapshot: null, connected: false };
const RECONNECT_MS = 3_000;
const NOOP_SUBSCRIBE = () => () => undefined;

function streamUrl(): string {
  const base = typeof window !== 'undefined' ? window.wbfm?.baseUrl ?? '' : '';
  return `${base.replace(/\/$/, '')}${API.workSignals}/stream`;
}

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? window.wbfm?.token : undefined;
  return token ? { 'x-wbfm-token': token } : {};
}

function parseBlock(block: string, onSnapshot: (snapshot: WorkSignalSnapshot) => void): void {
  const lines = block.split('\n');
  const event = lines.find((line) => line.startsWith('event: '))?.slice(7);
  const data = lines.find((line) => line.startsWith('data: '))?.slice(6);
  if (event !== 'work_signal' || !data) return;
  try {
    onSnapshot(JSON.parse(data) as WorkSignalSnapshot);
  } catch {
    // 非法帧丢弃，下一次快照会覆盖
  }
}

async function consume(
  response: Response,
  onSnapshot: (snapshot: WorkSignalSnapshot) => void,
  signal: AbortSignal,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('work signal stream has no body');
  const decoder = new TextDecoder();
  let buffer = '';
  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf('\n\n');
    while (index >= 0) {
      parseBlock(buffer.slice(0, index), onSnapshot);
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf('\n\n');
    }
  }
}

/**
 * 窗口内共享的工作信号 SSE 存储（2027-01-02）：
 * 侧栏/命令面板（待审批提醒）、对话页（运行态）与桌宠舞台原先各自建连；现在同一窗口只保留
 * 一条 `/api/work-signals/stream` 连接，按订阅者引用计数启停，断线 3s 自动重连。
 * 组件通过 `useWorkSignalStream` 订阅；无订阅者时释放连接与重连定时器。
 */
let state: WorkSignalState = DISABLED_STATE;
const listeners = new Set<() => void>();
let refCount = 0;
let controller: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function publish(patch: Partial<WorkSignalState>): void {
  const next: WorkSignalState = {
    snapshot: patch.snapshot !== undefined ? patch.snapshot : state.snapshot,
    connected: patch.connected !== undefined ? patch.connected : state.connected,
  };
  if (next.snapshot === state.snapshot && next.connected === state.connected) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

async function run(): Promise<void> {
  controller = new AbortController();
  const current = controller;
  try {
    const response = await fetch(streamUrl(), {
      headers: authHeaders(),
      cache: 'no-store',
      signal: current.signal,
    });
    if (!response.ok) throw new Error(`work signal stream ${response.status}`);
    publish({ connected: true });
    await consume(response, (snapshot) => publish({ snapshot, connected: true }), current.signal);
    if (!current.signal.aborted) publish({ connected: false });
  } catch {
    if (current.signal.aborted) return;
    publish({ connected: false });
  } finally {
    if (controller === current) controller = null;
    if (!current.signal.aborted && refCount > 0) {
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, RECONNECT_MS);
    }
  }
}

function start(): void {
  void run();
}

function stop(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  controller?.abort();
  controller = null;
  state = DISABLED_STATE;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (refCount === 0) start();
  refCount += 1;
  return () => {
    if (!listeners.delete(listener)) return;
    refCount = Math.max(0, refCount - 1);
    if (refCount === 0) stop();
  };
}

export function getWorkSignalState(): WorkSignalState {
  return state;
}

/** 订阅共享工作信号流；enabled=false 时不建立连接并返回空态 */
export function useWorkSignalStream(enabled: boolean): WorkSignalState {
  return React.useSyncExternalStore(
    enabled ? subscribe : NOOP_SUBSCRIBE,
    () => (enabled ? state : DISABLED_STATE),
    () => DISABLED_STATE,
  );
}
