// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { useI18n } from '@/lib/i18n/use-i18n';
import { createNavigationAndCreateCommands } from '../navigation-commands';

type Translate = ReturnType<typeof useI18n>['t'];

const makeT = () =>
  vi.fn((key: string, vars?: Record<string, string | number>) =>
    vars?.count !== undefined ? `${key}#${vars.count}` : key,
  ) as unknown as Translate;

describe('命令面板导航命令：审批中心（待审批提醒）', () => {
  it('待审批 >0 时描述显示数量，点击跳转 /approvals', () => {
    const navigate = vi.fn();
    const commands = createNavigationAndCreateCommands({ t: makeT(), navigate, pendingApprovals: 2 });
    const command = commands.find((item) => item.id === 'nav:approvals');
    expect(command).toBeDefined();
    expect(command?.label).toBe('commandPalette.commands.navApprovals.label');
    expect(command?.description).toBe('commandPalette.commands.navApprovals.pending#2');
    expect(command?.keywords).toEqual(
      expect.arrayContaining(['approval', '审批', '待审批']),
    );
    command?.action({ navigate, close: vi.fn(), conversationId: null });
    expect(navigate).toHaveBeenCalledWith('/approvals');
  });

  it('无待审批时描述回退为常规说明', () => {
    const commands = createNavigationAndCreateCommands({
      t: makeT(),
      navigate: vi.fn(),
      pendingApprovals: 0,
    });
    expect(commands.find((item) => item.id === 'nav:approvals')?.description).toBe(
      'commandPalette.commands.navApprovals.description',
    );
  });
});

describe('命令面板导航覆盖全部侧栏入口', () => {
  it('每个模块目标都有导航命令、文案与正确跳转路径', () => {
    const navigate = vi.fn();
    const commands = createNavigationAndCreateCommands({ t: makeT(), navigate });
    const destinations: Array<[string, string, string]> = [
      ['nav:chat', 'commandPalette.commands.navChat.label', '/chat'],
      ['nav:knowledge', 'commandPalette.commands.navKnowledge.label', '/knowledge'],
      ['nav:tasks', 'commandPalette.commands.navTasks.label', '/tasks'],
      ['nav:reports', 'nav.reports.label', '/reports'],
      ['nav:approvals', 'commandPalette.commands.navApprovals.label', '/approvals'],
      ['nav:audit', 'nav.audit.label', '/audit'],
      ['nav:plans', 'nav.plans.label', '/plans'],
      ['nav:capabilities', 'nav.capabilities.label', '/capabilities'],
      ['nav:flows', 'commandPalette.commands.navFlows.label', '/flows'],
      ['nav:assistants', 'commandPalette.commands.navAssistants.label', '/assistants'],
      ['nav:meetings', 'meeting.nav', '/meetings'],
      ['nav:journal', 'nav.journal.label', '/journal'],
      ['nav:settings', 'commandPalette.commands.navSettings.label', '/settings'],
    ];
    for (const [id, labelKey, href] of destinations) {
      const command = commands.find((item) => item.id === id);
      expect(command, id).toBeDefined();
      expect(command?.group, id).toBe('navigation');
      expect(command?.label, id).toBe(labelKey);
      expect(command?.description, id).toBeTruthy();
      navigate.mockClear();
      command?.action({ navigate, close: vi.fn(), conversationId: null });
      expect(navigate, id).toHaveBeenCalledWith(href);
    }
  });
});
