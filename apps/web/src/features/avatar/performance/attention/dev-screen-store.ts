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
