import {
  PET_PERFORMANCE_SAY_MAX_CHARS,
  type PetPerformanceCommand,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../services/base/deps';
import type {
  DesktopActionGateMeta,
  TaskActionIndicator,
  TaskActionIndicatorInput,
  TaskActionIndicatorOutcome,
} from './types';

/** 默认可取消提示窗口（毫秒）；可被运行时/测试覆盖 */
export const DEFAULT_ACTION_INDICATOR_WINDOW_MS = 300;

function compact(text: string | undefined, max: number): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * 动作前提示文案：只含工具名/目标摘要/动作摘要，不拼原始参数，避免泄露敏感正文。
 * 长度钳制在 pet say 契约上限内，保证可用现有 directive 通道发送。
 */
export function buildActionIndicatorPrompt(input: {
  toolName: string;
  targetSummary?: string;
  actionSummary?: string;
}): string {
  const tool = compact(input.toolName, 40) || '桌面动作';
  const target = compact(input.targetSummary, 48);
  const action = compact(input.actionSummary, 40);
  const raw = `准备执行 ${tool}${target ? `，目标 ${target}` : ''}${action ? `（${action}）` : ''}`;
  // 动作前提示保持短句（不超过 120 字），且不突破 say 契约上限
  const max = Math.min(PET_PERFORMANCE_SAY_MAX_CHARS, 120);
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

/**
 * 复用现有 pet directive 通道显示“目标与动作提示”：发送 say 指令（tts=false），
 * 不创建覆盖层、不拦截点击、不替代 HITL；通道不可用或失败时静默跳过，不阻断执行链。
 */
export function createPetTaskActionIndicator(
  deps: Pick<ServiceDeps, 'pet'>,
): TaskActionIndicator {
  return {
    async show(input: TaskActionIndicatorInput): Promise<void> {
      const pet = deps.pet;
      if (!pet) return;
      const command: PetPerformanceCommand = {
        kind: 'say',
        text: buildActionIndicatorPrompt({
          toolName: input.toolName,
          targetSummary: input.targetSummary,
          actionSummary: input.actionSummary,
        }),
        tts: false,
      };
      try {
        await pet.perform(command);
      } catch {
        // 提示仅辅助可见性：失败/离线不阻断动作，也不重试
      }
    },
  };
}

/**
 * 短暂可取消窗口：signal 中止或 run 已停止立即取消；窗口结束前仍检查停止状态。
 * 返回 cancelled=true 时调用方不得执行任何写动作。
 */
export function waitForActionIndicatorWindow(input: {
  windowMs: number;
  signal?: AbortSignal;
  isStopped?: () => boolean;
}): Promise<TaskActionIndicatorOutcome> {
  const windowMs =
    Number.isFinite(input.windowMs) && input.windowMs > 0 ? Math.floor(input.windowMs) : 0;
  const stoppedNow = () => input.signal?.aborted === true || input.isStopped?.() === true;
  if (stoppedNow()) {
    return Promise.resolve({ shown: true, cancelled: true, reason: 'STOP_SIGNAL', windowMs });
  }
  if (windowMs === 0) {
    return Promise.resolve({ shown: true, cancelled: false, windowMs });
  }
  return new Promise<TaskActionIndicatorOutcome>((resolve) => {
    let settled = false;
    const finish = (cancelled: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
      resolve({
        shown: true,
        cancelled,
        ...(reason ? { reason } : {}),
        windowMs,
      });
    };
    const onAbort = () => finish(true, 'STOP_SIGNAL');
    const timer = setTimeout(() => {
      finish(stoppedNow(), stoppedNow() ? 'STOPPED' : undefined);
    }, windowMs);
    (timer as { unref?: () => void }).unref?.();
    input.signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 提示 + 可取消窗口编排：无指示器时如实返回 shown=false，不伪造提示 */
export async function indicateBeforeDesktopAction(input: {
  indicator?: TaskActionIndicator;
  meta: DesktopActionGateMeta;
  runId: string;
  callId: string;
  windowMs: number;
  signal?: AbortSignal;
  isStopped?: () => boolean;
}): Promise<TaskActionIndicatorOutcome> {
  if (!input.indicator) {
    return { shown: false, cancelled: false, reason: 'NO_INDICATOR', windowMs: 0 };
  }
  const meta = input.meta;
  const request = meta.actionRequest;
  const indicatorInput: TaskActionIndicatorInput = {
    runId: input.runId,
    callId: input.callId,
    toolName: request.action.toolName,
    targetSummary: meta.targetSummary ?? request.target.targetId,
    actionSummary: request.action.argsSummary ?? request.action.actionId,
    actionRequest: request,
  };
  try {
    await input.indicator.show(indicatorInput);
  } catch {
    // 指示通道失败不阻断执行链
  }
  const waited = await waitForActionIndicatorWindow({
    windowMs: input.windowMs,
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.isStopped ? { isStopped: input.isStopped } : {}),
  });
  if (waited.cancelled) {
    try {
      await input.indicator.cancel?.({ callId: input.callId, runId: input.runId });
    } catch {
      // 取消失败不影响“窗口内已取消不执行”的结论
    }
  }
  return { ...waited, shown: true };
}
