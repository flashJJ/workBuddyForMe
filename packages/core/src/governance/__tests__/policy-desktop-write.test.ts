import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { DEFAULT_AGENT_POLICY, type AgentPolicy } from '@wbfm/shared/schemas';
import {
  DESKTOP_CONTROL_TOOLS,
  DESKTOP_WRITE_TOOLS,
  evaluateAgentPolicy,
  isDesktopControlTool,
  isDesktopWriteTool,
} from '../policy';

function policy(overrides: Partial<AgentPolicy> = {}): AgentPolicy {
  return { ...DEFAULT_AGENT_POLICY, ...overrides };
}

describe('v7.10 R1-4 桌面写工具策略加固', () => {
  const EXPECTED_DESKTOP_WRITE_TOOLS = [
    'mouse_move',
    'mouse_click',
    'mouse_scroll',
    'keyboard_type',
    'keyboard_press',
    'window_focus',
    'app_launch',
    'browser_open',
    'browser_click',
    'browser_type',
    'browser_close',
  ] as const;

  it('DESKTOP_WRITE_TOOLS 补齐 11 个写工具并与旧别名一致', () => {
    expect([...DESKTOP_WRITE_TOOLS].sort()).toEqual([...EXPECTED_DESKTOP_WRITE_TOOLS].sort());
    expect(DESKTOP_CONTROL_TOOLS).toBe(DESKTOP_WRITE_TOOLS);
    for (const name of EXPECTED_DESKTOP_WRITE_TOOLS) {
      expect(isDesktopWriteTool(name)).toBe(true);
      expect(isDesktopControlTool(name)).toBe(true);
    }
    for (const name of [
      'screen_snapshot',
      'window_list',
      'uia_list',
      'browser_read',
      'browser_snapshot',
      'browser_observe',
      'write_file',
      'fetch_webpage',
    ]) {
      expect(isDesktopWriteTool(name)).toBe(false);
      expect(isDesktopControlTool(name)).toBe(false);
    }
  });

  it('桌面写工具即使误传 read/write/danger 或进入 tools.allow/dangerAllow，也仅 full_access 模式 allow', () => {
    const workspacePath = resolve('ws');
    const basePolicy = policy({
      tools: {
        deny: [],
        allow: [...DESKTOP_WRITE_TOOLS, '*'],
        dangerAllow: [...DESKTOP_WRITE_TOOLS, '*'],
      },
    });
    for (const name of DESKTOP_WRITE_TOOLS) {
      for (const permission of ['read', 'write', 'danger'] as const) {
        const base = { policy: basePolicy, toolName: name, permission };
        expect(evaluateAgentPolicy({ ...base, mode: 'plan_only' })).toMatchObject({
          decision: 'deny',
          reasonCode: 'MODE_DENY',
        });
        expect(evaluateAgentPolicy({ ...base, mode: 'confirm_each' })).toMatchObject({
          decision: 'ask',
          reasonCode: 'MODE_ASK',
        });
        expect(
          evaluateAgentPolicy({
            ...base,
            mode: 'auto_edits',
            workspacePath,
            pathTargets: [resolve('ws', 'file.txt')],
          }),
        ).toMatchObject({ decision: 'ask', reasonCode: 'MODE_ASK' });
        expect(
          evaluateAgentPolicy({ ...base, mode: 'auto_edits', workspacePath }),
        ).toMatchObject({ decision: 'ask', reasonCode: 'MODE_ASK' });
        expect(evaluateAgentPolicy({ ...base, mode: 'smart_approve' })).toMatchObject({
          decision: 'ask',
          reasonCode: 'MODE_ASK',
        });
        expect(evaluateAgentPolicy({ ...base, mode: 'full_access' })).toMatchObject({
          decision: 'allow',
          reasonCode: 'MODE_ALLOW',
        });
      }
    }
  });

  it('full_access 下策略 deny/path deny/domain deny 仍优先于模式 allow', () => {
    expect(
      evaluateAgentPolicy({
        policy: policy({
          tools: { deny: ['window_focus'], allow: [], dangerAllow: [] },
          paths: { ...DEFAULT_AGENT_POLICY.paths, deniedRoots: [resolve('ws')] },
          domains: { ...DEFAULT_AGENT_POLICY.domains, deny: ['evil.com'] },
        }),
        toolName: 'window_focus',
        permission: 'read',
        mode: 'full_access',
      }),
    ).toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY' });

    expect(
      evaluateAgentPolicy({
        policy: policy({
          paths: { ...DEFAULT_AGENT_POLICY.paths, deniedRoots: [resolve('ws')] },
        }),
        toolName: 'browser_click',
        permission: 'danger',
        mode: 'full_access',
        workspacePath: resolve('ws'),
        pathTargets: [resolve('ws', 'file.txt')],
      }),
    ).toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY' });

    expect(
      evaluateAgentPolicy({
        policy: policy({
          domains: { ...DEFAULT_AGENT_POLICY.domains, deny: ['evil.com'] },
        }),
        toolName: 'browser_open',
        permission: 'danger',
        mode: 'full_access',
        domain: 'evil.com',
      }),
    ).toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY' });
  });

  it('非桌面工具 read/tools.allow/dangerAllow/auto_edits 行为不回归', () => {
    const workspacePath = resolve('ws');
    expect(
      evaluateAgentPolicy({
        policy: policy({ tools: { deny: [], allow: ['write_file'], dangerAllow: ['fetch_webpage'] } }),
        toolName: 'write_file',
        permission: 'write',
        mode: 'confirm_each',
      }),
    ).toMatchObject({ decision: 'allow', reasonCode: 'POLICY_ALLOW' });
    expect(
      evaluateAgentPolicy({
        policy: policy({ tools: { deny: [], allow: [], dangerAllow: [] } }),
        toolName: 'write_file',
        permission: 'write',
        mode: 'auto_edits',
        workspacePath,
        pathTargets: [resolve('ws', 'file.txt')],
      }),
    ).toMatchObject({ decision: 'allow', reasonCode: 'MODE_ALLOW' });
    expect(
      evaluateAgentPolicy({
        policy: policy({ tools: { deny: [], allow: ['write_file'], dangerAllow: [] } }),
        toolName: 'write_file',
        permission: 'write',
        mode: 'auto_edits',
        workspacePath,
      }),
    ).toMatchObject({ decision: 'allow', reasonCode: 'POLICY_ALLOW' });
    expect(
      evaluateAgentPolicy({
        policy: policy({ tools: { deny: [], allow: [], dangerAllow: ['fetch_webpage'] } }),
        toolName: 'fetch_webpage',
        permission: 'danger',
        mode: 'smart_approve',
      }),
    ).toMatchObject({ decision: 'allow', reasonCode: 'POLICY_ALLOW' });
    expect(
      evaluateAgentPolicy({
        policy: policy(),
        toolName: 'knowledge_search',
        permission: 'read',
        mode: 'plan_only',
      }),
    ).toMatchObject({ decision: 'allow', reasonCode: 'MODE_ALLOW' });
  });
});
