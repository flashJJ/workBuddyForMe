import { createSelfRepository } from '@wbfm/database';
import type {
  LifeActionId,
  LifeBook,
  LifeDecisionInput,
  LifeDecisionLog,
  LifeDecisionOutcome,
  LifeDecisionRecord,
  LifeThread,
} from '@wbfm/shared/pet-life';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { applySelfExtraction } from '../extract/self-extract-apply';
import { resolveSelfKey } from '../self-key';
import { applyLifeBook, getLifeBook } from './book-service';
import { recordLifeDecision } from './decision-service';

/**
 * v7.12 Life Director 落账：
 * - 决策日志记录接受/拒绝/完成/中断与评分理由（pet-life.decisions.<selfKey>）；
 * - 人生事件通过 applyLifeBook 写入；完成时按关键词推进一条 setup 伏笔；
 * - 完成时复用 applySelfExtraction 写入记忆候选/经历（遵守自我记忆开关与红线门禁）。
 */
const ACTION_LABELS: Record<LifeActionId, string> = {
  'scene-play': '看一段小剧场',
  'scene-improvise': '即兴演一小段',
  'roam-walk': '去桌面散散步',
  'theater-open': '打开小剧场',
  'memory-share': '分享最近的回忆',
  'desire-share': '聊聊她的心愿',
  'chat-invite': '聊聊天',
  'builtin-eat': '干饭',
  'builtin-fat': '炸毛一下',
};

const THREAD_MATCHERS: Record<LifeActionId, RegExp> = {
  'scene-play': /剧场|故事|表演|台本|戏/,
  'scene-improvise': /即兴|故事|表演|创作/,
  'roam-walk': /散步|漫游|探索|出门|逛街/,
  'theater-open': /剧场|故事|台本|戏/,
  'memory-share': /回忆|记忆|往事/,
  'desire-share': /心愿|愿望|想要/,
  'chat-invite': /聊天|夜话|陪伴|说话/,
  'builtin-eat': /甜点|点心|吃|干饭|料理/,
  'builtin-fat': /炸毛|生气|嘴硬|闹脾气/,
};

export interface LifeOutcomeInput extends LifeDecisionInput {
  selfKey?: string;
}

export interface LifeOutcomeResult {
  record: LifeDecisionRecord;
  log: LifeDecisionLog;
  book: LifeBook;
  memoryRecorded: boolean;
}

function eventSummary(actionId: LifeActionId, outcome: LifeDecisionOutcome): string {
  const label = ACTION_LABELS[actionId];
  switch (outcome) {
    case 'accepted':
      return `她提议${label}，得到了同意。`;
    case 'declined':
      return `她提议${label}，被温柔地婉拒了。`;
    case 'completed':
      return `我们一起${label}，又留下了一小段回忆。`;
    case 'interrupted':
      return `她本想${label}，中途被打断了。`;
  }
}

function matchOpenThread(book: LifeBook, actionId: LifeActionId): LifeThread | null {
  const matcher = THREAD_MATCHERS[actionId];
  return book.threads.find((thread) => (
    (thread.status === 'setup' || thread.status === 'developing')
    && matcher.test(`${thread.title} ${thread.promise}`)
  )) ?? null;
}

function recordCompletedMemory(
  deps: ServiceDeps,
  selfKey: string,
  actionId: LifeActionId,
  sourceId: string,
  now: Date,
): boolean {
  if (createSettingsService(deps).get().selfMemoryEnabled === false) return false;
  const profile = createSelfRepository(deps.db).profile.find(selfKey);
  if (!profile || profile.status !== 'active') return false;
  const day = now.toISOString().slice(0, 10);
  const result = applySelfExtraction(deps, {
    selfKey,
    extracted: {
      memories: [{
        kind: 'experience',
        content: `今天我和主人一起${ACTION_LABELS[actionId]}，我把它记在心里了。`,
        importance: 0.45,
        confidence: 0.75,
        subjectKey: `proposal:${actionId}:${day}`,
        occurredAt: now.toISOString(),
        evidenceMessageId: sourceId.slice(0, 80),
      }],
      desires: [],
    },
    conversationId: `proposal:${actionId}`,
    sourceMessageId: sourceId.slice(0, 80),
    now,
  });
  return result.inserted > 0 || result.updated > 0;
}

/** 交互结果落账：先写决策日志，再写人生事件；完成时按需推进伏笔并复用记忆写入。 */
export function recordLifeOutcome(
  deps: ServiceDeps,
  input: LifeOutcomeInput,
  options: { now?: Date } = {},
): LifeOutcomeResult {
  const selfKey = input.selfKey ?? resolveSelfKey(deps);
  const nowDate = options.now ?? new Date();
  const nowIso = nowDate.toISOString();
  const { log, record } = recordLifeDecision(deps, {
    actionId: input.actionId,
    outcome: input.outcome,
    score: input.score,
    reasons: input.reasons,
    note: input.note,
    at: input.at ?? nowIso,
  }, { selfKey, now: nowDate });

  const currentBook = getLifeBook(deps, { selfKey, now: nowDate });
  const thread = input.outcome === 'completed' ? matchOpenThread(currentBook, input.actionId) : null;
  const appended = applyLifeBook(deps, {
    type: 'append-event',
    kind: `interaction:${input.outcome}`,
    summary: eventSummary(input.actionId, input.outcome),
    threadId: thread?.id ?? null,
    sourceId: `decision:${record.id}`,
  }, { selfKey, now: nowDate });
  let book = appended.ok ? appended.book : currentBook;
  if (thread && thread.status === 'setup') {
    const advanced = applyLifeBook(deps, { type: 'advance-thread', threadId: thread.id }, { selfKey, now: nowDate });
    if (advanced.ok) book = advanced.book;
  }
  const memoryRecorded = input.outcome === 'completed'
    ? recordCompletedMemory(deps, selfKey, input.actionId, record.id, nowDate)
    : false;
  return { record, log, book, memoryRecorded };
}
