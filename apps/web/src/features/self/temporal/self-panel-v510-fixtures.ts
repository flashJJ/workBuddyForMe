/** 自我面板 v5.10 测试夹具（批次 24 从 self-panel-v510.test.tsx 外提，守 260 行预警） */
import type { SelfDateView, SelfProfile } from '@wbfm/shared/types';

export function makeProfile(): SelfProfile {
  return {
    id: '1',
    selfKey: 'vrm:builtin:xuetuan',
    displayName: '雪团',
    selfReference: '我',
    origin: '我是从一张设定卡里醒过来的。',
    narrative: '我是雪团。',
    narrativeVersion: 2,
    traits: [],
    likes: [],
    dislikes: [],
    boundaries: [],
    status: 'active',
    originStoryAt: '2026-01-01T00:00:00.000Z',
    lastReflectedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

export const DATE: SelfDateView = {
  id: '9',
  selfKey: 'vrm:builtin:xuetuan',
  kind: 'birthday',
  title: '她的生日',
  month: 12,
  day: 1,
  year: 2024,
  leadDays: 1,
  enabled: true,
  lastAnnouncedOn: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  daysUntil: 3,
  ordinal: 3,
  nextOn: '2026-12-01',
};

export const OVERVIEW = {
  profile: makeProfile(),
  counts: { memories: 0, candidates: 0, desires: 0, strategies: 0 },
  settings: {
    selfMemoryEnabled: true,
    selfReflectEnabled: true,
    selfIdleExpressionEnabled: true,
    selfInitiativeEnabled: false,
    selfInitiativeDailyLimit: 3,
    selfInitiativeMinGapMinutes: 180,
  },
  temporal: {
    daysTogether: 45,
    lastChatAt: null,
    nextDate: DATE,
    weekly: { memories: 2, milestones: 1, initiatives: 3, replies: 2 },
  },
};

export function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function withinCard(root: HTMLElement, text: string): HTMLInputElement | HTMLButtonElement {
  const element = Array.from(root.querySelectorAll('input,button')).find((node) => {
    const input = node as HTMLInputElement;
    return input.placeholder === text || node.textContent?.trim() === text;
  });
  if (!element) throw new Error(`找不到控件：${text}`);
  return element as HTMLInputElement | HTMLButtonElement;
}
