import type { SessionIntent } from '@wbfm/shared/schemas';

/**
 * v6.13 M2：会话写者契约。
 *
 * 只有会话裁决通过的意图才会回调对应 writer；业务层（剧本/presence）只提交意图，
 * 不再直接调用控制器/状态写入函数。
 */
export type SessionCleanupTrigger = 'exit' | 'replay' | 'interrupt' | 'act';

export interface SessionWriters {
  body?: (intent: SessionIntent) => void;
  scene?: (intent: SessionIntent) => void;
  prop?: (intent: SessionIntent) => void;
  scale?: (intent: SessionIntent) => void;
  camera?: (intent: SessionIntent) => void;
  audio?: (intent: SessionIntent) => void;
  /** 收场 / 重播 / 打断的统一清理入口 */
  cleanup?: (trigger: SessionCleanupTrigger) => void;
}

const stack: SessionWriters[] = [];

/** 登记写入者（栈顶生效）；返回幂等解绑函数 */
export function bindSessionWriters(writers: SessionWriters): () => void {
  stack.push(writers);
  let bound = true;
  return () => {
    if (!bound) return;
    bound = false;
    const index = stack.lastIndexOf(writers);
    if (index >= 0) stack.splice(index, 1);
  };
}

export function activeSessionWriters(): SessionWriters | null {
  return stack.length > 0 ? stack[stack.length - 1]! : null;
}

/** 按通道分发写入；未登记该通道的 writer 时静默跳过 */
export function dispatchSessionIntent(intent: SessionIntent): void {
  const writers = activeSessionWriters();
  if (!writers) return;
  if (intent.channel === 'body') writers.body?.(intent);
  else if (intent.channel === 'scene') writers.scene?.(intent);
  else if (intent.channel === 'prop') writers.prop?.(intent);
  else if (intent.channel === 'scale') writers.scale?.(intent);
  else if (intent.channel === 'camera') writers.camera?.(intent);
  else if (intent.channel === 'audio') writers.audio?.(intent);
}

export function dispatchSessionCleanup(trigger: SessionCleanupTrigger): void {
  activeSessionWriters()?.cleanup?.(trigger);
}

/** 测试/换场重置：清空写入者栈 */
export function resetSessionWriters(): void {
  stack.length = 0;
}
