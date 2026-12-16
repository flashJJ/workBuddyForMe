import * as React from 'react';
import type { AttentionTarget } from '@wbfm/shared/schemas';

/** dev/CDP 屏幕目标注入的进程内 store；不经过 preload，不向普通网页授权。 */
let current: AttentionTarget | null = null;
const listeners = new Set<() => void>();

export function setDevAttentionTarget(target: AttentionTarget | null): void {
  current = target;
  for (const listener of listeners) listener();
}

export function getDevAttentionTarget(): AttentionTarget | null { return current; }

/** dev 目标只属于当前模型会话；换模型/卸载时清空，不重放给新 VRM。 */
export function clearDevAttentionOnModelChange(): void {
  if (current?.source === 'debug' && current.attentionId.startsWith('debug-screen-')) {
    setDevAttentionTarget(null);
  }
}

export function subscribeDevAttention(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 模型加载/切换 effect 共用：只清理 dev 屏幕目标，不影响外部显式 target。 */
export function useClearDevAttentionOnModelChange(modelKey: string | null, enabled: boolean): void {
  React.useEffect(() => {
    if (!enabled || !modelKey) return;
    clearDevAttentionOnModelChange();
    return clearDevAttentionOnModelChange;
  }, [modelKey, enabled]);
}
