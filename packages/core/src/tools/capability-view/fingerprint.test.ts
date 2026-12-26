import { describe, expect, it } from 'vitest';
import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { createToolRuntime } from '../tool-runtime';
import {
  assistantCapabilityOf,
  compileSessionCapabilityView,
  emptySessionCapabilityView,
} from './index';

const SHA256_RE = /^[0-9a-f]{64}$/;

/** 含展示层字段的完整助手视图（证明展示字段不进指纹） */
function assistant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'asst-1',
    name: '助手甲',
    enabledTools: ['current_time', 'fetch_webpage'],
    memoryEnabled: true,
    knowledgeBaseIds: ['kb-1'],
    skillNames: ['skill-a'],
    emoji: '🙂',
    color: '#123456',
    systemPrompt: '绝密提示词-SECRET-PROMPT',
    temperature: 0.7,
    cardId: 'card-1',
    stagePlan: null,
    ...overrides,
  };
}

describe('会话能力视图：展示切换不扩权与指纹', () => {
  it('同一助手切换形象/声线/提示词/角色卡/语气前后 allowedTools 与指纹完全一致', () => {
    const before = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant()),
      runtime: { flowTools: ['flow:wf-pub'], memoryWorkspace: true, pet: true },
    });
    const after = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(
        assistant({
          name: '换装后的助手',
          emoji: '🎭',
          color: '#abcdef',
          systemPrompt: '完全不同的人格提示词-SECRET-PROMPT-2',
          temperature: 1.4,
          cardId: 'card-2',
        }),
      ),
      runtime: { flowTools: ['flow:wf-pub'], memoryWorkspace: true, pet: true },
    });
    expect(after.allowedTools).toEqual(before.allowedTools);
    expect(after.sourceFingerprint).toBe(before.sourceFingerprint);
    expect(after.sourceFingerprint).not.toContain('SECRET');
  });

  it('task 展示切换前后能力视图与指纹一致且不含提示词', () => {
    const before = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(assistant()),
      permissionMode: 'confirm_each',
    });
    const after = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(
        assistant({ emoji: '🎭', systemPrompt: 'SECRET-PROMPT', cardId: 'card-9', temperature: 1.8 }),
      ),
      permissionMode: 'confirm_each',
    });
    expect(after.allowedTools).toEqual(before.allowedTools);
    expect(after.sourceFingerprint).toBe(before.sourceFingerprint);
  });

  it('切换助手、会话类型、权限模式或能力输入时指纹按规则变化', () => {
    const baseInput = {
      session: 'task' as const,
      assistant: assistantCapabilityOf(assistant()),
      permissionMode: 'confirm_each',
    };
    const base = compileSessionCapabilityView(baseInput);
    const otherAssistant = compileSessionCapabilityView({
      ...baseInput,
      assistant: assistantCapabilityOf(assistant({ id: 'asst-2' })),
    });
    expect(otherAssistant.sourceFingerprint).not.toBe(base.sourceFingerprint);

    const otherEnabled = compileSessionCapabilityView({
      ...baseInput,
      assistant: assistantCapabilityOf(assistant({ enabledTools: ['current_time'] })),
    });
    expect(otherEnabled.sourceFingerprint).not.toBe(base.sourceFingerprint);

    const otherMode = compileSessionCapabilityView({ ...baseInput, permissionMode: 'read_only' });
    expect(otherMode.allowedTools).toEqual(base.allowedTools);
    expect(otherMode.sourceFingerprint).not.toBe(base.sourceFingerprint);

    const otherSession = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant()),
    });
    expect(otherSession.sourceFingerprint).not.toBe(base.sourceFingerprint);
  });

  it('空视图与无能力视图指纹稳定且为 sha256', () => {
    const a = emptySessionCapabilityView('chat');
    const b = compileSessionCapabilityView({ session: 'chat', assistant: null, includeFlows: false });
    expect(a.allowedTools).toEqual([]);
    expect(a.sourceFingerprint).toBe(b.sourceFingerprint);
    expect(a.sourceFingerprint).toMatch(SHA256_RE);
  });
});

describe('能力包安装只读绑定：显式扩权走同一契约并留审计', () => {
  const catalog = {
    search: () => [],
    install: () => {
      throw new Error('本用例不触发安装');
    },
  } as unknown as NonNullable<ServiceDeps['capabilityCatalog']>;

  it('只读工具经能力视图校验后回写白名单并写 capability_bound 审计', () => {
    const bound: Array<{ assistantId: string; enabledTools: string[] }> = [];
    const audits: Array<Record<string, unknown>> = [];
    const runtime = createToolRuntime({
      capabilityCatalog: catalog,
      bindAssistantTools: (assistantId: string, enabledTools: string[]) => {
        bound.push({ assistantId, enabledTools });
      },
      audit: {
        safeAppend: (input: Record<string, unknown>) => {
          audits.push(input);
          return null;
        },
      } as unknown as NonNullable<ServiceDeps['audit']>,
    } as unknown as ServiceDeps);
    const ctx = runtime.createContext(assistant({ id: 'asst-bind' }) as unknown as Assistant);
    const result = ctx.bindTools!(['mouse_click', 'capability_search']);
    expect(result).toEqual({ added: ['capability_search'], skipped: ['mouse_click'] });
    expect(bound).toEqual([
      { assistantId: 'asst-bind', enabledTools: ['current_time', 'fetch_webpage', 'capability_search'] },
    ]);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      kind: 'capability_bound',
      actor: 'agent',
      tool: 'capability_search',
      decision: 'allow',
    });
    expect(String(audits[0]!.outcome)).toContain('assistant:asst-bind');
    expect(JSON.stringify(audits[0])).not.toContain('SECRET-PROMPT');
  });
});
