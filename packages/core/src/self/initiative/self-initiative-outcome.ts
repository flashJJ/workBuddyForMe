import { createSelfRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import { recordStrategyOutcome } from '../self-strategy';
import { resolveSelfAssistant } from '../temporal/self-assistant';

/**
 * v5.8 主动发起的结果回收：发送 10 分钟后看用户是否回应，
 * 连续 3 次无回应进入 24 小时冷却。v5.10 只按动作取事件，
 * 高频 blocked 审计不再挤占评估窗口。
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** 发送后多久内算「用户有回应」 */
export const INITIATIVE_REPLY_WINDOW_MS = 10 * MINUTE_MS;
/** 连续无回应达到该次数进入冷却 */
export const INITIATIVE_IGNORE_STREAK = 3;
/** 忽略冷却时长 */
export const INITIATIVE_COOLDOWN_HOURS = 24;

export interface InitiativeOutcome {
  replied: number;
  ignored: number;
  cooldownUntil: Date | null;
}

/**
 * 用户是否在窗口内回应过。
 * 按当前助手过滤，避免 A 的主动发起被 B 的对话误判为「有回应」；
 * 助手不可判定时退回全局口径。
 */
function hasUserReply(
  deps: ServiceDeps,
  fromIso: string,
  toIso: string,
  assistantId: string | null,
): boolean {
  const row = assistantId
    ? (deps.db
        .prepare(
          `SELECT 1 AS hit FROM messages m
             JOIN conversations c ON c.id = m.conversation_id
            WHERE m.role = 'user' AND m.created_at >= ? AND m.created_at <= ?
              AND c.assistant_id = ?
            LIMIT 1`,
        )
        .get(fromIso, toIso, assistantId) as { hit: number } | undefined)
    : (deps.db
        .prepare(
          `SELECT 1 AS hit FROM messages
            WHERE role = 'user' AND created_at >= ? AND created_at <= ?
            LIMIT 1`,
        )
        .get(fromIso, toIso) as { hit: number } | undefined);
  return Boolean(row);
}

/**
 * 回收上一条已成熟的主动发起：发送 10 分钟后检查是否有用户消息。
 * 每次只评估最早一条未评估记录，幂等；连续 3 次忽略则进入 24h 冷却。
 */
export function evaluateInitiativeOutcomes(
  deps: ServiceDeps,
  options: { selfKey: string; now?: Date },
): InitiativeOutcome {
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  // 只取发起与结果三类：高频 blocked 记录不再挤占评估窗口
  const events = repo.events.listByActions(
    options.selfKey,
    ['initiative.send', 'initiative.replied', 'initiative.ignored'],
    400,
  );
  const sends = events
    .filter((event) => event.action === 'initiative.send')
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  const outcomes = events.filter(
    (event) => event.action === 'initiative.replied' || event.action === 'initiative.ignored',
  );
  const assistantId = resolveSelfAssistant(deps)?.id ?? null;
  const next = sends[outcomes.length];
  if (next) {
    const sentAt = Date.parse(next.createdAt);
    if (Number.isFinite(sentAt) && now.getTime() - sentAt >= INITIATIVE_REPLY_WINDOW_MS) {
      const replied = hasUserReply(
        deps,
        next.createdAt,
        new Date(sentAt + INITIATIVE_REPLY_WINDOW_MS).toISOString(),
        assistantId,
      );
      recordSelfEvent(deps, {
        selfKey: options.selfKey,
        actor: 'system',
        action: replied ? 'initiative.replied' : 'initiative.ignored',
        targetKind: 'desire',
        targetId: next.targetId,
        summary: replied ? '用户有回应' : '10 分钟内无回应',
        at: now.toISOString(),
      });
      recordStrategyOutcome(deps, {
        selfKey: options.selfKey,
        domain: 'initiative',
        key: 'initiative:desire-driven',
        statement: '在他空闲时，用一件我在意的小事开口。',
        success: replied,
        now,
      });
    }
  }

  const outcomeEvents = repo.events.listByActions(
    options.selfKey,
    ['initiative.replied', 'initiative.ignored'],
    400,
  );
  let streak = 0;
  let latestIgnored: number | null = null;
  for (const event of outcomeEvents) {
    if (event.action === 'initiative.ignored') {
      streak += 1;
      latestIgnored ??= Date.parse(event.createdAt);
    } else {
      break;
    }
  }
  const cooldownUntil =
    streak >= INITIATIVE_IGNORE_STREAK && latestIgnored !== null
      ? new Date(latestIgnored + INITIATIVE_COOLDOWN_HOURS * HOUR_MS)
      : null;
  const repliedCount = outcomeEvents.filter(
    (event) => event.action === 'initiative.replied',
  ).length;
  return {
    replied: repliedCount,
    ignored: outcomeEvents.length - repliedCount,
    cooldownUntil,
  };
}
