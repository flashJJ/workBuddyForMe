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
