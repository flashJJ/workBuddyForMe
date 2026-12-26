import type { Database } from 'better-sqlite3';
import type { ServiceDeps } from '../../services/base/deps';
import type { TaskControlRouter } from '../../task-control';
import type { OrchestratorEvent } from '../base/types';
import { tryReminderTurn } from '../turns/reminder-turn';
import { tryTaskControlTurn } from '../turns/task-control-turn';

interface PreTurnShortcutParams {
  deps: ServiceDeps;
  db: Database;
  taskControl: TaskControlRouter | null;
  assistantId: string;
  conversationId: string;
  assistantMessageId: string;
  userContent: string;
}

/**
 * v1.7 M5 + v7.37：零模型调用短路（先提醒，再任务控制意图）。
 * 命中返回需 yield 的事件列表；否则返回 null 继续正常模型回合。
 */
export async function tryPreTurnShortcuts(
  params: PreTurnShortcutParams,
): Promise<OrchestratorEvent[] | null> {
  const reminderEvents = await tryReminderTurn({
    deps: params.deps,
    db: params.db,
    assistantId: params.assistantId,
    assistantMessageId: params.assistantMessageId,
    userText: params.userContent,
  });
  if (reminderEvents) return reminderEvents;
  return tryTaskControlTurn({
    deps: params.deps,
    router: params.taskControl,
    assistantId: params.assistantId,
    conversationId: params.conversationId,
    assistantMessageId: params.assistantMessageId,
    userText: params.userContent,
  });
}
