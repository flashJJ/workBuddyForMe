/**
 * HITL 挂起确认注册表：orchestrator 遇到未授权工具时挂起当前调用，
 * 等待 /api/tools/confirm 端点 resolve；超时或客户端中断自动拒绝。
 * 进程内存实现（单实例本地应用），无需持久化。
 */
import type { ActionRequest } from '@wbfm/shared/schemas';

export type ConfirmationDecision = 'allow' | 'deny';
/** v2.13 M3：结算原因（timeout / abort 与显式拒绝区分，供审计） */
export type ConfirmationSettlement = 'allow' | 'deny' | 'timeout' | 'abort';

/** v7.10 Task 2：挂起确认附带的服务器生成授权上下文（客户端字段仅可校验，授权以本元数据为准） */
export interface PendingConfirmationMeta {
  /** 服务端生成的真实工具/助手/任务作用域，防止客户端偷换工具或助手持久放行 */
  toolName?: string;
  assistantId?: string;
  taskScope?: string;
  conversationId?: string;
  actionRequest?: ActionRequest;
  runGeneration?: number;
  stopEpoch?: number;
}

interface PendingEntry {
  callId: string;
  resolve: (decision: ConfirmationDecision) => void;
  timer: ReturnType<typeof setTimeout>;
  meta?: PendingConfirmationMeta;
}

export interface PendingConfirmations {
  /** 挂起等待确认；超时/abort 自动 deny（同会话同 callId 仅保留最新一条，跨会话互不覆盖） */
  request(
    callId: string,
    signal?: AbortSignal,
    onSettled?: (settlement: ConfirmationSettlement) => void,
    meta?: PendingConfirmationMeta,
  ): Promise<ConfirmationDecision>;
  /** 确认端点调用；scope 为会话/运行作用域（缺省按 callId 唯一匹配），返回 false 表示不存在或已超时 */
  resolve(callId: string, decision: ConfirmationDecision, scope?: string | null): boolean;
  /** v7.10 Task 2：resolve 前读取服务器生成的授权上下文（resolve 后清除） */
  getMeta(callId: string, scope?: string | null): PendingConfirmationMeta | undefined;
  /** 当前挂起数量（测试/观测用） */
  size(): number;
  /** 清理全部挂起（测试） */
  clear(): void;
}

/** v7.70：会话作用域键——同一 callId 跨会话并发时互不覆盖/误消费 */
function entryKey(callId: string, scope?: string | null): string {
  return scope ? `${scope}\u0000${callId}` : callId;
}

export const CONFIRMATION_TIMEOUT_MS = 120_000;

export function createPendingConfirmations(
  timeoutMs: number = CONFIRMATION_TIMEOUT_MS,
): PendingConfirmations {
  const pending = new Map<string, PendingEntry>();

  function findKey(callId: string, scope?: string | null): string | undefined {
    if (scope) {
      const scoped = entryKey(callId, scope);
      if (pending.has(scoped)) return scoped;
      return pending.has(callId) ? callId : undefined;
    }
    if (pending.has(callId)) return callId;
    const matches = [...pending.entries()].filter(([, entry]) => entry.callId === callId);
    return matches.length === 1 ? matches[0]![0] : undefined;
  }

  return {
    request(callId, signal, onSettled, meta) {
      // 预中止信号不会触发 addEventListener：直接拒绝并通知结算，避免白等超时
      if (signal?.aborted) {
        try {
          onSettled?.('abort');
        } catch {
          // 审计回调失败不阻断拒绝
        }
        return Promise.resolve('deny');
      }
      const key = entryKey(callId, meta?.conversationId);
      // 同一作用域内重复 callId 直接拒绝旧条目（跨会话同 callId 使用不同键互不影响）
      pending.get(key)?.resolve('deny');
      return new Promise<ConfirmationDecision>((resolvePromise) => {
        let settled = false;
        const finish = (
          decision: ConfirmationDecision,
          settlement: ConfirmationSettlement,
        ) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          pending.delete(key);
          signal?.removeEventListener('abort', onAbort);
          try {
            onSettled?.(settlement);
          } catch {
            // 审计回调失败不阻断确认流程；调用方自行记录
          }
          resolvePromise(decision);
        };
        const timer = setTimeout(() => finish('deny', 'timeout'), timeoutMs);
        // 不阻止进程退出（测试/桌面进程收尾）
        (timer as { unref?: () => void }).unref?.();
        const onAbort = () => finish('deny', 'abort');
        pending.set(key, {
          callId,
          resolve: (decision) => finish(decision, decision),
          timer,
          ...(meta ? { meta } : {}),
        });
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },

    resolve(callId, decision, scope) {
      const key = findKey(callId, scope);
      const entry = key ? pending.get(key) : undefined;
      if (!entry) return false;
      entry.resolve(decision);
      return true;
    },

    getMeta(callId, scope) {
      const key = findKey(callId, scope);
      return key ? pending.get(key)?.meta : undefined;
    },

    size() {
      return pending.size;
    },

    clear() {
      // 逐条以 deny 结算并清监听，避免等待方永久悬挂
      for (const entry of [...pending.values()]) entry.resolve('deny');
    },
  };
}
