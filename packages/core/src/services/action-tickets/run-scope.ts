import type { DesktopRunControlRegistry } from './run-control';

/**
 * v7.10 Task 5：chat/flow/subagent 等非 TaskRunner 入口的 runControl 作用域。
 * - beginRun 登记同一 run/control 代际；baseSignal（客户端断开/外部 abort）也会 stopRun；
 * - runControl.stopRun/stopAll 同步触发中止回调 → 合并信号 abort，驱动入口收尾；
 * - finish 只按自身 runGeneration release + 清理票据（旧 finally 不触碰新代际）。
 */
export interface RunControlScope {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  /** 合并 baseSignal 与 runControl 停止信号 */
  signal: AbortSignal;
  finish(): void;
}

export interface BeginRunScopeInput {
  runControl?: Pick<
    DesktopRunControlRegistry,
    'beginRun' | 'registerAbort' | 'releaseRun' | 'stopRun'
  > | null;
  runId: string;
  /** 可选的独立 runControl 键：同会话并发聊天回合用唯一键避免共享代际互相取消 */
  runControlId?: string;
  baseSignal?: AbortSignal;
  /** 入口自有 AbortController（flow/subagent 的取消入口复用同一 controller） */
  abortController?: AbortController;
  /** finish 时清理自身代际未用票据（失败忽略） */
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  /** 停止（非自然 finish）附加回调，例如标记入口取消态 */
  onStop?: (reason: string) => void;
}

export function beginRunControlScope(input: BeginRunScopeInput): RunControlScope {
  const runControl = input.runControl ?? null;
  const controlId = input.runControlId ?? input.runId;
  const state = runControl?.beginRun(controlId) ?? {
    runId: controlId,
    runGeneration: 1,
    stopEpoch: 1,
    stopped: false,
  };
  const stopController = input.abortController ?? new AbortController();
  const signal = input.baseSignal
    ? AbortSignal.any([input.baseSignal, stopController.signal])
    : stopController.signal;
  let finished = false;
  const unregister =
    runControl?.registerAbort(controlId, state.runGeneration, (reason) => {
      if (!stopController.signal.aborted) stopController.abort();
      try {
        input.onStop?.(reason);
      } catch {
        // 入口停止钩子失败不阻断其它清理
      }
    }) ?? (() => undefined);
  const onBaseAbort = () => {
    try {
      runControl?.stopRun(controlId, { runGeneration: state.runGeneration });
    } catch {
      // 已收口/非法状态不阻断
    }
  };
  if (input.baseSignal) {
    if (input.baseSignal.aborted) onBaseAbort();
    else input.baseSignal.addEventListener('abort', onBaseAbort, { once: true });
  }
  return {
    runId: input.runId,
    runGeneration: state.runGeneration,
    stopEpoch: state.stopEpoch,
    signal,
    finish: () => {
      if (finished) return;
      finished = true;
      input.baseSignal?.removeEventListener('abort', onBaseAbort);
      unregister();
      try {
        runControl?.releaseRun(controlId, state.runGeneration);
      } catch {
        // 清理失败不阻断终态
      }
      try {
        input.cancelRunTickets?.(input.runId, state.runGeneration);
      } catch {
        // 清理失败不阻断终态
      }
    },
  };
}
