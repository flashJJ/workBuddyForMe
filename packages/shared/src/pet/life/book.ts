/**
 * v7.12 人生之书（Life Book）：持续连载的章节、伏笔与人生事件。
 * 类型/默认/净化 + 状态机动作在 book-actions.ts；存储于 settings_kv 的 pet-life.book.<selfKey>。
 */
export const LIFE_BOOK_VERSION = 1 as const;
export const LIFE_BOOK_LIMITS = {
  title: 80, premise: 240, chapterTitle: 80, theme: 40, goal: 80, summary: 200,
  threadTitle: 80, promise: 200, eventSummary: 200,
  chapters: 50, threads: 80, events: 200, listMax: 6,
} as const;

export type LifeChapterStatus = 'active' | 'closed';
export type LifeThreadStatus = 'setup' | 'developing' | 'payoff' | 'dropped';

export interface LifeChapter {
  id: string;
  index: number;
  title: string;
  theme: string;
  phase: string;
  status: LifeChapterStatus;
  goals: string[];
  summary: string;
  keyEvents: string[];
  openedAt: string;
  closedAt: string | null;
}

export interface LifeThread {
  id: string;
  title: string;
  promise: string;
  status: LifeThreadStatus;
  priority: number;
  dueAt: string | null;
  chapterId: string | null;
  relatedEventIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LifeEvent {
  id: string;
  at: string;
  kind: string;
  summary: string;
  chapterId: string | null;
  threadId: string | null;
  sourceId: string | null;
}

export interface LifeBook {
  version: typeof LIFE_BOOK_VERSION;
  selfKey: string;
  title: string;
  premise: string;
  chapters: LifeChapter[];
  threads: LifeThread[];
  events: LifeEvent[];
  updatedAt: string;
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function stringList(value: unknown, maxItems: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item, itemMax)).filter(Boolean).slice(0, maxItems);
}

export function createDefaultLifeBook(
  selfKey: string,
  now: string = new Date().toISOString(),
): LifeBook {
  return {
    version: LIFE_BOOK_VERSION,
    selfKey,
    title: '她的一生',
    premise: '从相遇开始，慢慢写下去。',
    chapters: [{
      id: 'chapter-1',
      index: 1,
      title: '第一章 · 相遇',
      theme: '初识',
      phase: '相遇',
      status: 'active',
      goals: ['认识彼此的习惯', '留下第一段共同回忆'],
      summary: '',
      keyEvents: [],
      openedAt: now,
      closedAt: null,
    }],
    threads: [],
    events: [],
    updatedAt: now,
  };
}

function sanitizeChapter(raw: unknown, index: number, fallbackNow: string): LifeChapter | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const title = text(value.title, LIFE_BOOK_LIMITS.chapterTitle);
  if (!title) return null;
  return {
    id: text(value.id, 60) || `chapter-${index + 1}`,
    index: typeof value.index === 'number' && Number.isFinite(value.index)
      ? Math.max(1, Math.floor(value.index))
      : index + 1,
    title,
    theme: text(value.theme, LIFE_BOOK_LIMITS.theme),
    phase: text(value.phase, LIFE_BOOK_LIMITS.theme),
    status: value.status === 'closed' ? 'closed' : 'active',
    goals: stringList(value.goals, LIFE_BOOK_LIMITS.listMax, LIFE_BOOK_LIMITS.goal),
    summary: text(value.summary, LIFE_BOOK_LIMITS.summary),
    keyEvents: stringList(value.keyEvents, 20, LIFE_BOOK_LIMITS.eventSummary),
    openedAt: text(value.openedAt, 40) || fallbackNow,
    closedAt: text(value.closedAt, 40) || null,
  };
}

function sanitizeThread(raw: unknown, fallbackNow: string): LifeThread | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const title = text(value.title, LIFE_BOOK_LIMITS.threadTitle);
  if (!title) return null;
  const status: LifeThreadStatus = value.status === 'developing' || value.status === 'payoff' || value.status === 'dropped'
    ? value.status
    : 'setup';
  return {
    id: text(value.id, 60) || `thread-${fallbackNow}`,
    title,
    promise: text(value.promise, LIFE_BOOK_LIMITS.promise),
    status,
    priority: typeof value.priority === 'number' && Number.isFinite(value.priority)
      ? Math.min(5, Math.max(1, Math.round(value.priority)))
      : 3,
    dueAt: text(value.dueAt, 40) || null,
    chapterId: text(value.chapterId, 60) || null,
    relatedEventIds: stringList(value.relatedEventIds, 20, 60),
    createdAt: text(value.createdAt, 40) || fallbackNow,
    updatedAt: text(value.updatedAt, 40) || fallbackNow,
  };
}

function sanitizeEvent(raw: unknown, fallbackNow: string): LifeEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const summary = text(value.summary, LIFE_BOOK_LIMITS.eventSummary);
  if (!summary) return null;
  return {
    id: text(value.id, 60) || `event-${fallbackNow}`,
    at: text(value.at, 40) || fallbackNow,
    kind: text(value.kind, 40) || 'event',
    summary,
    chapterId: text(value.chapterId, 60) || null,
    threadId: text(value.threadId, 60) || null,
    sourceId: text(value.sourceId, 80) || null,
  };
}

/** 读取持久化值时做保守净化；版本不符或结构损坏回落默认书籍。 */
export function sanitizeLifeBook(raw: unknown, selfKey: string, now: string = new Date().toISOString()): LifeBook {
  const fallback = createDefaultLifeBook(selfKey, now);
  if (!raw || typeof raw !== 'object') return fallback;
  const value = raw as Record<string, unknown>;
  if (value.version !== LIFE_BOOK_VERSION) return fallback;
  const chapters = Array.isArray(value.chapters)
    ? value.chapters.map((item, index) => sanitizeChapter(item, index, now)).filter((item): item is LifeChapter => item !== null).slice(0, LIFE_BOOK_LIMITS.chapters)
    : [];
  const threads = Array.isArray(value.threads)
    ? value.threads.map((item) => sanitizeThread(item, now)).filter((item): item is LifeThread => item !== null).slice(0, LIFE_BOOK_LIMITS.threads)
    : [];
  const events = Array.isArray(value.events)
    ? value.events.map((item) => sanitizeEvent(item, now)).filter((item): item is LifeEvent => item !== null).slice(-LIFE_BOOK_LIMITS.events)
    : [];
  return {
    version: LIFE_BOOK_VERSION,
    selfKey,
    title: text(value.title, LIFE_BOOK_LIMITS.title) || fallback.title,
    premise: text(value.premise, LIFE_BOOK_LIMITS.premise) || fallback.premise,
    chapters: chapters.length > 0 ? chapters : fallback.chapters,
    threads,
    events,
    updatedAt: text(value.updatedAt, 40) || now,
  };
}
