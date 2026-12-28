import { createSelfRepository } from '@wbfm/database';
import { localDateKey } from '@wbfm/shared/schemas';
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
/** 借飞书口播稿的短句口语节奏：先问一句日常话，再记成她自己的小日记。 */
const ACTION_ASK: Record<LifeActionId, string> = {
  'scene-play': '看一段小剧场',
  'scene-improvise': '现编一小段故事',
  'roam-walk': '去屏幕边散散步',
  'theater-open': '去小剧场演一场',
  'memory-share': '讲一件最近记着的小事',
  'desire-share': '说说小心愿',
  'chat-invite': '聊两句',
  'builtin-eat': '去干饭',
  'builtin-fat': '炸一小下毛',
};

const ACTION_DONE: Record<LifeActionId, string> = {
  'scene-play': '看了一段小剧场',
  'scene-improvise': '现编了一小段故事',
  'roam-walk': '去屏幕边散了散步',
  'theater-open': '去小剧场演了一场',
  'memory-share': '一起提起一件最近记着的小事',
  'desire-share': '聊了聊小心愿',
  'chat-invite': '聊了两句',
  'builtin-eat': '一起干饭，吃得香喷喷',
  'builtin-fat': '看她炸了一小下毛，都笑了',
};

const ACTION_MEMORY_LINES: Record<LifeActionId, string> = {
  'scene-play': '今天和主人看了段小剧场，我到现在还在偷偷乐。',
  'scene-improvise': '今天现编了段小故事讲给主人听，我讲得可认真了。',
  'roam-walk': '今天沿着屏幕边散了散步，主人看着我走，我可神气了。',
  'theater-open': '今天去小剧场演了一场，主人在台下，我一点都没怯场。',
  'memory-share': '今天我把一件记着的小事讲给主人听，说着说着心里软软的。',
  'desire-share': '今天我把小心愿说给主人听了，说完轻松多啦。',
  'chat-invite': '今天和主人聊了两句，我开心了好一阵。',
  'builtin-eat': '今天和主人一起干饭，我吃得可香了。',
  'builtin-fat': '今天故意炸了一小下毛，主人居然笑了，我也有点想笑。',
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
  switch (outcome) {
    case 'accepted':
      return `她问能不能${ACTION_ASK[actionId]}，你说好呀。`;
    case 'declined':
      return `她问能不能${ACTION_ASK[actionId]}，你说改天吧，她就乖乖等着了。`;
    case 'completed':
      return `你们${ACTION_DONE[actionId]}，她又悄悄记下了一笔。`;
    case 'interrupted':
      return `她刚想${ACTION_ASK[actionId]}，就被手头的事打断了。`;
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
  const day = localDateKey(now.getTime());
  const result = applySelfExtraction(deps, {
    selfKey,
    extracted: {
      memories: [{
        kind: 'experience',
        content: ACTION_MEMORY_LINES[actionId],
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
