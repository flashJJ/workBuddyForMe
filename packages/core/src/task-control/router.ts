import { createHash } from 'node:crypto';
import type { ServiceDeps, TaskRunnerPort } from '../services/base/service-deps';
import { createSettingsService } from '../services/settings/settings-service';
import {
  createDesktopModeController,
  replyControlRequested,
  replyModeSwitched,
} from '../desktop-mode';
import {
  countOtherAssistantActive,
  isActiveTaskStatus,
  selectOwnedRuns,
  type OwnershipLanguage,
  type TaskOwnerContext,
} from '../task-ownership';
import { createTaskControlDispatcher } from './dispatch';
import {
  isCancelConfirm,
  parseTaskControlIntent,
  type ParsedTaskControlIntent,
  type TaskControlAction,
} from './intent';
import {
  TASK_CONTROL_DEDUPE_TTL_MS,
  type DedupeEntry,
  type PendingCancel,
  type TaskControlChannel,
  type TaskControlOutcome,
  type TaskControlResultCode,
  type TaskControlRouter,
} from './types';

export type {
  TaskControlChannel,
  TaskControlOutcome,
  TaskControlRequest,
  TaskControlResultCode,
  TaskControlRouter,
} from './types';
export { TASK_CONTROL_CONFIRM_TTL_MS, TASK_CONTROL_DEDUPE_TTL_MS } from './types';

/**
 * v7.37 统一任务控制意图路由（候选 23 + 25）：
 * - 只作用于当前会话 + 当前助手拥有的活跃运行；
 * - 上下文短句无 owned 活跃时不拦截（回落模型），明确命令返回可读解释；
 * - 取消歧义短句二次确认；requestId 幂等（只缓存已执行副作用，换动作清缓存）；
 * - 每次路由写脱敏审计 task_control_intent（动作/通道/结果/明确度，不落原文）。
 */

const REASON_CODES: Partial<Record<TaskControlResultCode, string>> = {
  no_active: 'TASK_CONTROL_NO_ACTIVE',
  clarify: 'TASK_CONTROL_AMBIGUOUS',
  needs_confirm: 'TASK_CONTROL_CONFIRM_REQUIRED',
  duplicate: 'TASK_CONTROL_DUPLICATE',
  failed: 'TASK_CONTROL_FAILED',
};

function decisionOf(result: TaskControlResultCode | undefined): 'allow' | 'ask' | 'deny' {
  if (result === 'executed' || result === 'duplicate') return 'allow';
  if (result === 'clarify' || result === 'needs_confirm') return 'ask';
  return 'deny';
}

export function createTaskControlRouter(input: {
  deps: ServiceDeps;
  taskRunner: TaskRunnerPort;
  now?: () => number;
}): TaskControlRouter {
  const { deps, taskRunner } = input;
  const nowFn = input.now ?? (() => Date.now());
  const dedupe = new Map<string, DedupeEntry>();
  const pendingCancels = new Map<string, PendingCancel>();
  const dispatcher = createTaskControlDispatcher({ deps, taskRunner, pendingCancels });
  // v7.39：三模式控制器（单 router 实例内保持模式状态；只操作对应 runId 的暂停/恢复）
  const desktopMode = createDesktopModeController({ taskRunner });

  const resolveLang = (): OwnershipLanguage => {
    try {
      return createSettingsService(deps).get().language === 'en-US' ? 'en-US' : 'zh-CN';
    } catch {
      return 'zh-CN';
    }
  };

  const readState = (ctx: TaskOwnerContext) => {
    const all = taskRunner.listActiveRuns().filter((run) => isActiveTaskStatus(run.status));
    return {
      owned: selectOwnedRuns(all, ctx),
      otherAssistantActiveCount: countOtherAssistantActive(all, ctx),
    };
  };

  const writeAudit = (params: {
    conversationId: string;
    action: TaskControlAction;
    channel: TaskControlChannel;
    result: TaskControlResultCode;
    explicitness: ParsedTaskControlIntent['explicitness'];
    runId: string | null;
  }): void => {
    deps.audit?.safeAppend({
      kind: 'task_control_intent',
      actor: 'user',
      runId: params.runId,
      conversationId: params.conversationId,
      decision: decisionOf(params.result),
      ...(REASON_CODES[params.result] ? { reasonCode: REASON_CODES[params.result]! } : {}),
      outcome: `action:${params.action};channel:${params.channel};result:${params.result};explicitness:${params.explicitness}`,
    });
  };

  const prune = (now: number): void => {
    for (const [key, entry] of dedupe) if (entry.expiresAt <= now) dedupe.delete(key);
    for (const [key, pending] of pendingCancels) if (pending.expiresAt <= now) pendingCancels.delete(key);
  };

  /** 缓存已执行副作用；任一不同动作执行成功前清空该会话旧缓存（pause→resume→pause 不误判） */
  const cacheOutcome = (key: string, conversationId: string, outcome: TaskControlOutcome, now: number): void => {
    for (const [existingKey, entry] of dedupe) {
      if (entry.conversationId === conversationId) dedupe.delete(existingKey);
    }
    dedupe.set(key, { conversationId, expiresAt: now + TASK_CONTROL_DEDUPE_TTL_MS, outcome });
  };

  /** v7.39：mode 意图（三模式切换/请求接管），不要求 owned 活跃任务、不受多候选澄清影响 */
  const handleMode = (
    intent: ParsedTaskControlIntent,
    lang: OwnershipLanguage,
    ownedRunId: string | null,
  ): TaskControlOutcome => {
    const mode = intent.mode ?? 'control';
    if (intent.requestOnly) {
      const result = desktopMode.requestControl(ownedRunId);
      return {
        handled: true, action: 'mode', mode: result.mode, targetRunId: ownedRunId,
        result: result.accepted ? 'executed' : 'failed',
        reply: replyControlRequested(result, lang),
      };
    }
    const change = desktopMode.setMode(mode);
    return {
      handled: true, action: 'mode', mode: change.mode, result: 'executed',
      reply: replyModeSwitched(change, lang), targetRunId: change.resumed ?? null,
    };
  };

  return {
    handle(request) {
      const now = nowFn();
      prune(now);
      const lang = resolveLang();
      const channel = request.channel ?? 'chat';
      const text = request.text.trim();
      const ctx: TaskOwnerContext = {
        conversationId: request.conversationId,
        assistantId: request.assistantId,
      };
      const requestKey = request.requestId
        ? `r:${request.requestId}`
        : `d:${channel}:${request.conversationId}:${createHash('sha1').update(text.replace(/\s+/g, ' ')).digest('hex').slice(0, 12)}`;

      // 1) 待确认的取消：仅下一轮确认短语执行；其他消息清除待确认并继续解析
      const pending = pendingCancels.get(request.conversationId);
      if (pending) {
        pendingCancels.delete(request.conversationId);
        if (isCancelConfirm(text)) {
          const cached = dedupe.get(requestKey);
          if (cached) {
            const duplicate: TaskControlOutcome = { ...cached.outcome, action: 'cancel', result: 'duplicate' };
            writeAudit({
              conversationId: request.conversationId,
              action: 'cancel',
              channel,
              result: 'duplicate',
              explicitness: 'explicit',
              runId: pending.runId,
            });
            return duplicate;
          }
          const { owned, otherAssistantActiveCount } = readState(ctx);
          const outcome = dispatcher.confirmCancel(
            { request, ctx, owned, otherAssistantActiveCount, lang, now },
            pending,
          );
          if (outcome.result === 'executed') cacheOutcome(requestKey, request.conversationId, outcome, now);
          writeAudit({
            conversationId: request.conversationId,
            action: 'cancel',
            channel,
            result: outcome.result ?? 'failed',
            explicitness: 'explicit',
            runId: outcome.targetRunId ?? pending.runId,
          });
          return outcome;
        }
      }

      // 2) 窄规则解析
      const intent = parseTaskControlIntent(text);
      if (!intent) return { handled: false };
      if (intent.action === 'mode') {
        const { owned: modeOwned } = readState(ctx);
        const outcome = handleMode(intent, lang, modeOwned[0]?.id ?? null);
        writeAudit({
          conversationId: request.conversationId,
          action: 'mode',
          channel,
          result: outcome.result ?? 'failed',
          explicitness: intent.explicitness,
          runId: outcome.targetRunId ?? null,
        });
        return outcome;
      }
      const { owned, otherAssistantActiveCount } = readState(ctx);
      if (intent.explicitness === 'contextual' && owned.length === 0) return { handled: false };

      // 3) 幂等：只对副作用动作查询缓存（status 只读不缓存）
      if (intent.action !== 'status') {
        const cached = dedupe.get(requestKey);
        if (cached) {
          const duplicate: TaskControlOutcome = {
            ...cached.outcome,
            action: intent.action,
            result: 'duplicate',
          };
          writeAudit({
            conversationId: request.conversationId,
            action: intent.action,
            channel,
            result: 'duplicate',
            explicitness: intent.explicitness,
            runId: duplicate.targetRunId ?? null,
          });
          return duplicate;
        }
      }

      // 4) 分派 + 缓存 + 审计
      const outcome = dispatcher.dispatch(
        { request, ctx, owned, otherAssistantActiveCount, lang, now },
        intent,
      );
      if (outcome.result === 'executed' && intent.action !== 'status') {
        cacheOutcome(requestKey, request.conversationId, outcome, now);
      }
      writeAudit({
        conversationId: request.conversationId,
        action: intent.action,
        channel,
        result: outcome.result ?? 'failed',
        explicitness: intent.explicitness,
        runId: outcome.targetRunId ?? null,
      });
      return outcome;
    },
  };
}
