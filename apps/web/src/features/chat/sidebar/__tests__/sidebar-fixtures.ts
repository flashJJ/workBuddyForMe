import { vi } from 'vitest';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';

/** 可控窄屏 matchMedia 桩（jsdom 默认无 matchMedia） */
export function installMatchMedia(): { setNarrow: (value: boolean) => void } {
  let narrow = false;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('max-width: 767px') && narrow,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  return {
    setNarrow: (value: boolean) => {
      narrow = value;
    },
  };
}

export const makeProject = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id,
  name: id,
  emoji: null,
  color: null,
  description: '',
  instructions: '',
  defaultAssistantId: null,
  knowledgeBaseIds: [],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 0,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...over,
});

export const makeConv = (id: string, over: Partial<Conversation> = {}): Conversation => ({
  id,
  assistantId: 'a1',
  title: id,
  lastMessageAt: null,
  summary: null,
  summaryTurns: 0,
  modelId: null,
  projectId: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...over,
});
