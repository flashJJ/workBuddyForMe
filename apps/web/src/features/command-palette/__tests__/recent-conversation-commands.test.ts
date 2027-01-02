// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { Conversation } from '@wbfm/shared/types';
import type { useI18n } from '@/lib/i18n/use-i18n';
import { commandIconFor, createRecentConversationCommands } from '../use-commands';

type Translate = ReturnType<typeof useI18n>['t'];

const t = vi.fn((key: string, vars?: Record<string, string | number>) =>
  vars?.count !== undefined ? `${key}:${vars.count}` : key,
) as unknown as Translate;

function conversation(overrides: Partial<Conversation> & { id: string }): Conversation {
  return {
    assistantId: 'assistant-1',
    title: '默认会话',
    lastMessageAt: null,
    summary: null,
    summaryTurns: 0,
    modelId: null,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('命令面板最近会话快速切换（conv:open:<id>）', () => {
  it('标题即命令标签：置顶/最近描述、空标题回退、关键词与 /chat?conversation= 深链', () => {
    const navigate = vi.fn();
    const commands = createRecentConversationCommands(
      [
        conversation({ id: 'c1', title: '置顶会话标题', pinned: true }),
        conversation({ id: 'c2', title: '', lastMessageAt: '2027-01-01T01:00:00.000Z' }),
      ],
      t,
      navigate,
    );
    expect(commands.map((cmd) => cmd.id)).toEqual(['conv:open:c1', 'conv:open:c2']);
    expect(commands[0]?.label).toBe('置顶会话标题');
    expect(commands[0]?.description).toBe('commandPalette.commands.convPinned');
    expect(commands[0]?.group).toBe('conversation');
    expect(commands[0]?.keywords).toEqual(expect.arrayContaining(['会话', '切换', '最近']));
    expect(commands[1]?.label).toBe('commandPalette.commands.convUntitled');
    expect(commands[1]?.description).toBe('commandPalette.commands.convRecent');

    commands[0]?.action({ navigate, close: vi.fn(), conversationId: null });
    expect(navigate).toHaveBeenCalledWith('/chat?conversation=c1');
  });

  it('最多 8 条、会话 id 进入深链前编码、动态命令图标回退', () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      conversation({ id: `c/${index}`, title: `会话 ${index}` }),
    );
    const navigate = vi.fn();
    const commands = createRecentConversationCommands(many, t, navigate, 8);
    expect(commands).toHaveLength(8);
    expect(commands[0]?.label).toBe('会话 0');
    commands[0]?.action({ navigate, close: vi.fn(), conversationId: null });
    expect(navigate).toHaveBeenCalledWith('/chat?conversation=c%2F0');
    expect(commandIconFor('conv:open:any-id')).toBeDefined();
    expect(commandIconFor('help:shortcuts')).toBeDefined();
    expect(commandIconFor('unknown:command')).toBeUndefined();
  });

  it('带助手/项目上下文时描述显示上下文并纳入关键词（项目优先于助手）', () => {
    const navigate = vi.fn();
    const commands = createRecentConversationCommands(
      [
        conversation({ id: 'c1', title: '项目会话', projectId: 'p1', assistantId: 'a1' }),
        conversation({ id: 'c2', title: '助手会话', projectId: null, assistantId: 'a2' }),
        conversation({ id: 'c3', title: '无上下文', projectId: null, assistantId: 'missing' }),
      ],
      t,
      navigate,
      8,
      {
        assistants: [
          { id: 'a1', name: '项目助手' } as never,
          { id: 'a2', name: '写作助手' } as never,
        ],
        projects: [{ id: 'p1', name: '星港项目' } as never],
      },
    );
    expect(commands[0]?.description).toBe('星港项目 · commandPalette.commands.convRecent');
    expect(commands[0]?.keywords).toEqual(expect.arrayContaining(['星港项目', '项目助手']));
    expect(commands[1]?.description).toBe('写作助手 · commandPalette.commands.convRecent');
    expect(commands[1]?.keywords).toEqual(expect.arrayContaining(['写作助手']));
    expect(commands[2]?.description).toBe('commandPalette.commands.convRecent');
  });
});
