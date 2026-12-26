import { describe, expect, it } from 'vitest';
import type { WorkSignalSnapshot } from '@wbfm/shared';
import { deriveConversationActivity } from '../activity';
import { sidebarVisibleIds } from '../../page/workspace/use-chat-sidebar-shortcuts';
import { makeConv, makeProject } from './sidebar-fixtures';

const baseSignal = {
  key: 'chat:1',
  source: 'chat' as const,
  runId: '1',
  title: '运行',
  outcome: 'running' as const,
  attention: 'none' as const,
  activity: 'thinking' as const,
  stepLabel: null,
  completedSteps: 0,
  totalSteps: null,
  startedAt: '2026-12-26T00:00:00.000Z',
  updatedAt: '2026-12-26T00:00:00.000Z',
  endedAt: null,
  errorReason: null,
  deepLink: '/chat?conversation=c1',
};

const snapshot = (over: Partial<WorkSignalSnapshot> = {}): WorkSignalSnapshot => ({
  seq: 1,
  generatedAt: '2026-12-26T00:00:00.000Z',
  signals: [],
  approvals: [],
  ...over,
});

describe('deriveConversationActivity（v7.41）', () => {
  it('运行中信号按 deepLink conversation 归属，终态/非运行 outcome 忽略', () => {
    expect(deriveConversationActivity(null)).toEqual({});
    const result = deriveConversationActivity(
      snapshot({
        signals: [
          baseSignal,
          { ...baseSignal, key: 'chat:2', runId: '2', deepLink: '/chat?conversation=c2', endedAt: '2026-12-26T00:01:00.000Z' },
          { ...baseSignal, key: 'chat:3', runId: '3', deepLink: '/chat?conversation=c3', outcome: 'succeeded' },
          { ...baseSignal, key: 'task:4', runId: '4', source: 'task', deepLink: '/tasks?conversation=c4', outcome: 'waiting' },
        ],
      }),
    );
    expect(result).toEqual({ c1: 'running', c4: 'running' });
  });

  it('待审批优先于运行中', () => {
    const result = deriveConversationActivity(
      snapshot({
        signals: [baseSignal],
        approvals: [
          {
            id: 'a1',
            source: 'tool',
            title: '确认',
            tool: null,
            permission: null,
            argsSummary: null,
            runId: '1',
            conversationId: 'c1',
            createdAt: '2026-12-26T00:00:00.000Z',
            expiresAt: null,
            deepLink: '/chat?conversation=c1',
          },
        ],
      }),
    );
    expect(result).toEqual({ c1: 'approval' });
  });
});

describe('sidebarVisibleIds（v7.41）', () => {
  const projects = [makeProject('p1'), makeProject('p2')];
  const conversations = [
    makeConv('c1', { projectId: 'p2' }),
    makeConv('c2'),
    makeConv('c3', { projectId: 'p1' }),
  ];

  it('项目视图按分组顺序，最近视图按列表顺序，搜索态按搜索结果', () => {
    expect(
      sidebarVisibleIds({
        view: 'projects',
        projects,
        conversations,
        searchText: '',
        searchResults: null,
      }),
    ).toEqual(['c3', 'c1', 'c2']);
    expect(
      sidebarVisibleIds({
        view: 'recent',
        projects,
        conversations,
        searchText: '',
        searchResults: null,
      }),
    ).toEqual(['c1', 'c2', 'c3']);
    expect(
      sidebarVisibleIds({
        view: 'projects',
        projects,
        conversations,
        searchText: 'c',
        searchResults: [makeConv('c2'), makeConv('c1')],
      }),
    ).toEqual(['c2', 'c1']);
  });
});
