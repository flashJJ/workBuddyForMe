/** v7.12 人生之书状态机动作（纯函数，与净化/类型分离控制文件行数）。 */
import {
  LIFE_BOOK_LIMITS,
  type LifeBook,
  type LifeChapter,
  type LifeEvent,
  type LifeThread,
} from './book';

export type LifeBookAction =
  | { type: 'rename-book'; title?: string; premise?: string }
  | { type: 'open-chapter'; title: string; theme?: string; phase?: string; goals?: string[] }
  | { type: 'close-chapter'; chapterId: string; summary?: string }
  | { type: 'add-thread'; title: string; promise?: string; chapterId?: string | null; priority?: number; dueAt?: string | null }
  | { type: 'advance-thread'; threadId: string }
  | { type: 'resolve-thread'; threadId: string; payoff?: boolean }
  | { type: 'append-event'; kind?: string; summary: string; chapterId?: string | null; threadId?: string | null; sourceId?: string | null };

export type LifeBookActionResult =
  | { ok: true; book: LifeBook }
  | { ok: false; reason: string };

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function stringList(value: unknown, maxItems: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item, itemMax)).filter(Boolean).slice(0, maxItems);
}

function uniqueId(prefix: string, existing: readonly string[], now: string): string {
  const stamp = now.replace(/[^0-9]/g, '').slice(0, 14) || '0';
  let seq = existing.length + 1;
  let candidate = `${prefix}-${stamp}-${seq}`;
  while (existing.includes(candidate)) {
    seq += 1;
    candidate = `${prefix}-${stamp}-${seq}`;
  }
  return candidate;
}

/** 章节/伏笔/事件状态机；非法动作返回可读 reason，不改原对象。 */
export function applyLifeBookAction(
  book: LifeBook,
  action: LifeBookAction,
  now: string = new Date().toISOString(),
): LifeBookActionResult {
  switch (action.type) {
    case 'rename-book': {
      if (action.title !== undefined && !text(action.title, LIFE_BOOK_LIMITS.title)) return { ok: false, reason: 'title-required' };
      if (action.premise !== undefined && !text(action.premise, LIFE_BOOK_LIMITS.premise)) return { ok: false, reason: 'premise-required' };
      return {
        ok: true,
        book: {
          ...book,
          title: action.title === undefined ? book.title : text(action.title, LIFE_BOOK_LIMITS.title),
          premise: action.premise === undefined ? book.premise : text(action.premise, LIFE_BOOK_LIMITS.premise),
          updatedAt: now,
        },
      };
    }
    case 'open-chapter': {
      const title = text(action.title, LIFE_BOOK_LIMITS.chapterTitle);
      if (!title) return { ok: false, reason: 'title-required' };
      const closed = book.chapters.map((chapter) => chapter.status === 'active'
        ? { ...chapter, status: 'closed' as const, closedAt: now }
        : chapter);
      const id = uniqueId('chapter', book.chapters.map((item) => item.id), now);
      const next: LifeChapter = {
        id,
        index: Math.max(0, ...book.chapters.map((item) => item.index)) + 1,
        title,
        theme: text(action.theme, LIFE_BOOK_LIMITS.theme),
        phase: text(action.phase, LIFE_BOOK_LIMITS.theme),
        status: 'active',
        goals: stringList(action.goals, LIFE_BOOK_LIMITS.listMax, LIFE_BOOK_LIMITS.goal),
        summary: '',
        keyEvents: [],
        openedAt: now,
        closedAt: null,
      };
      return { ok: true, book: { ...book, chapters: [...closed, next].slice(-LIFE_BOOK_LIMITS.chapters), updatedAt: now } };
    }
    case 'close-chapter': {
      const target = book.chapters.find((chapter) => chapter.id === action.chapterId);
      if (!target) return { ok: false, reason: 'chapter-not-found' };
      if (target.status === 'closed') return { ok: false, reason: 'chapter-already-closed' };
      const summary = action.summary === undefined ? target.summary : text(action.summary, LIFE_BOOK_LIMITS.summary);
      return {
        ok: true,
        book: {
          ...book,
          chapters: book.chapters.map((chapter) => chapter.id === target.id
            ? { ...chapter, status: 'closed', summary, closedAt: now }
            : chapter),
          updatedAt: now,
        },
      };
    }
    case 'add-thread': {
      const title = text(action.title, LIFE_BOOK_LIMITS.threadTitle);
      if (!title) return { ok: false, reason: 'title-required' };
      const id = uniqueId('thread', book.threads.map((item) => item.id), now);
      const thread: LifeThread = {
        id,
        title,
        promise: text(action.promise, LIFE_BOOK_LIMITS.promise),
        status: 'setup',
        priority: typeof action.priority === 'number' && Number.isFinite(action.priority)
          ? Math.min(5, Math.max(1, Math.round(action.priority)))
          : 3,
        dueAt: text(action.dueAt, 40) || null,
        chapterId: text(action.chapterId, 60) || null,
        relatedEventIds: [],
        createdAt: now,
        updatedAt: now,
      };
      return { ok: true, book: { ...book, threads: [...book.threads, thread].slice(-LIFE_BOOK_LIMITS.threads), updatedAt: now } };
    }
    case 'advance-thread': {
      const target = book.threads.find((thread) => thread.id === action.threadId);
      if (!target) return { ok: false, reason: 'thread-not-found' };
      if (target.status !== 'setup') return { ok: false, reason: 'thread-not-setup' };
      return {
        ok: true,
        book: {
          ...book,
          threads: book.threads.map((thread) => thread.id === target.id
            ? { ...thread, status: 'developing', updatedAt: now }
            : thread),
          updatedAt: now,
        },
      };
    }
    case 'resolve-thread': {
      const target = book.threads.find((thread) => thread.id === action.threadId);
      if (!target) return { ok: false, reason: 'thread-not-found' };
      if (target.status === 'payoff' || target.status === 'dropped') return { ok: false, reason: 'thread-already-resolved' };
      return {
        ok: true,
        book: {
          ...book,
          threads: book.threads.map((thread) => thread.id === target.id
            ? { ...thread, status: action.payoff === false ? 'dropped' : 'payoff', updatedAt: now }
            : thread),
          updatedAt: now,
        },
      };
    }
    case 'append-event': {
      const summary = text(action.summary, LIFE_BOOK_LIMITS.eventSummary);
      if (!summary) return { ok: false, reason: 'summary-required' };
      const chapterId = text(action.chapterId, 60) || book.chapters.find((chapter) => chapter.status === 'active')?.id || null;
      const threadId = text(action.threadId, 60) || null;
      if (threadId && !book.threads.some((thread) => thread.id === threadId)) return { ok: false, reason: 'thread-not-found' };
      const id = uniqueId('event', book.events.map((item) => item.id), now);
      const event: LifeEvent = {
        id,
        at: now,
        kind: text(action.kind, 40) || 'event',
        summary,
        chapterId,
        threadId,
        sourceId: text(action.sourceId, 80) || null,
      };
      return {
        ok: true,
        book: {
          ...book,
          chapters: book.chapters.map((chapter) => chapter.id === chapterId
            ? { ...chapter, keyEvents: [...chapter.keyEvents, summary].slice(-20) }
            : chapter),
          threads: book.threads.map((thread) => thread.id === threadId
            ? { ...thread, relatedEventIds: [...thread.relatedEventIds, id].slice(-20), updatedAt: now }
            : thread),
          events: [...book.events, event].slice(-LIFE_BOOK_LIMITS.events),
          updatedAt: now,
        },
      };
    }
  }
}
