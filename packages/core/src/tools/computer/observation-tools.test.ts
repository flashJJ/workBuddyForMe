import { describe, expect, it, vi } from 'vitest';
import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import { WindowUiaObservationProvider } from '../../computer/observation-provider';
import {
  ApproachTargetRefStore,
  getSharedApproachTargetRefStore,
} from '../../pet/approach-target-refs';
import type { ToolContext } from '../types';
import { createDesktopObserveTool } from './observation-tools';
import { createPetMcpContext } from '../../mcp/server/pet-context';
import type { PetChannelClient } from '../../pet/channel-client';

const ctx: ToolContext = { knowledgeBaseIds: [], retrieve: async () => [] };

const spatialRect = {
  space: 'dipGlobal' as const, x: 10, y: 20, width: 800, height: 600,
  displayId: 'main', scaleFactor: 1.25, geometryVersion: 3, observedAt: 1000,
};

function win(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '1234', title: '无标题 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 10, y: 20, width: 800, height: 600 }, spatialRect, isForeground: true, ...overrides,
  };
}

function element(overrides: Partial<UiaElement> = {}): UiaElement {
  return {
    name: '保存', controlType: 'Button', automationId: 'save', runtimeId: '42.7.8',
    windowHandle: '1234', processId: 42, rect: { x: 20, y: 40, width: 60, height: 30 },
    spatialRect, interactable: true, ...overrides,
  };
}

function setup(windows: WindowInfo[] = [win()], elements: UiaElement[] = [element()]) {
  const channel = {
    windowList: vi.fn(async () => ({ windows })),
    uiaList: vi.fn(async () => ({
      windowTitle: '无标题 - 记事本', windowHandle: '1234', elements, totalNodes: elements.length,
    })),
  };
  const provider = new WindowUiaObservationProvider({ channel, now: () => 1000, ttlMs: 5000 });
  let tokenSeq = 0;
  const refs = new ApproachTargetRefStore({
    registry: provider.registry, now: () => 1000, issueToken: () => `apr_test_${++tokenSeq}`,
  });
  return { tool: createDesktopObserveTool(provider, refs), provider, channel, refs };
}

describe('desktop_observe 只读工具入口', () => {
  it('窗口/UIA 唯一观察只返回脱敏摘要与 actionable=false，并签发一次性 targetRef', async () => {
    const { tool, channel, refs } = setup();
    const observed = await tool.run({ target: 'window', titleQuery: '记事', targetId: 'w1' }, ctx);
    expect(observed.ok).toBe(true);
    expect(observed.output).toContain('actionable=false');
    expect(observed.output).toContain('只读观察成功');
    expect(observed.output).toContain('targetRef=apr_test_1');
    expect(observed.output).not.toContain('记事本');
    expect(observed.output).not.toContain('1234');
    const redeemed = refs.redeem('apr_test_1');
    expect(redeemed.ok).toBe(true);
    if (redeemed.ok) {
      expect(redeemed.target).toMatchObject({ targetId: 'w1', actionable: false, verificationState: 'verified' });
    }
    expect(refs.redeem('apr_test_1')).toEqual({ ok: false, reason: 'ref-consumed' });

    const elementResult = await tool.run({
      target: 'uia-element', windowHandle: '1234', name: '保存', controlType: 'Button',
    }, ctx);
    expect(elementResult.output).toContain('button');
    expect(channel.uiaList).toHaveBeenCalledTimes(1);
  });

  it('未注入引用存储时使用共享 targetRef 存储，输出可被兑换且不回显原始句柄', async () => {
    const channel = {
      windowList: vi.fn(async () => ({ windows: [win()] })),
      uiaList: vi.fn(async () => ({ windowTitle: '无标题 - 记事本', windowHandle: '1234', elements: [], totalNodes: 0 })),
    };
    const provider = new WindowUiaObservationProvider({ channel });
    const tool = createDesktopObserveTool(provider);
    const observed = await tool.run({ target: 'window', titleQuery: '记事', targetId: 'w9' }, ctx);
    const matched = observed.output.match(/targetRef=(apr_[A-Za-z0-9_-]+)/);
    expect(matched?.[1]).toBeTruthy();
    expect(observed.output).not.toContain('1234');
    const redeemed = getSharedApproachTargetRefStore(provider.registry).redeem(matched![1]!);
    expect(redeemed.ok).toBe(true);
    if (redeemed.ok) expect(redeemed.target.targetId).toBe('w9');
  });

  it('D1-A 集成：desktop_observe 签发 targetRef 经 pet MCP pet_approach 解析下发完整目标', async () => {
    const { provider, refs } = setup();
    const tool = createDesktopObserveTool(provider, refs);
    const observed = await tool.run({ target: 'window', titleQuery: '记事', targetId: 'w40' }, ctx);
    const matched = observed.output.match(/targetRef=([A-Za-z0-9_-]+)/);
    expect(matched?.[1]).toBeTruthy();
    const command = vi.fn(async (request: unknown) => ({ ok: true, open: true, modelId: 'haru', request }));
    const client: PetChannelClient = {
      getInfo: () => ({ version: 1, url: 'http://127.0.0.1:1', token: 't', pid: 1, startedAt: '' }),
      getToken: () => 'token',
      status: async () => ({ open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false }),
      command: command as unknown as PetChannelClient['command'],
    };
    const mcp = createPetMcpContext({ client, approachTargetRefs: refs });
    const res = await mcp.callTool('pet_approach', { action: 'set', targetRef: matched![1] });
    expect(res?.isError).toBeUndefined();
    expect(command).toHaveBeenCalledTimes(1);
    const sent = command.mock.calls[0]![0] as {
      action: string; target: { action: string; target: Record<string, unknown> };
    };
    expect(sent.action).toBe('approach');
    expect(sent.target.action).toBe('set');
    expect(sent.target.target).toMatchObject({ targetId: 'w40', actionable: false, verificationState: 'verified' });
  });

  it('同名多候选要求确认，缺参/非法组合拒绝且不调用通道', async () => {
    const { tool, channel } = setup([win(), win({ handle: '5678', title: '计划 - 记事本' })]);
    const ambiguous = await tool.run({ target: 'window', titleQuery: '记事' }, ctx);
    expect(ambiguous.output).toContain('需要用户确认');
    expect(ambiguous.output).toContain('无标题 - 记事本');
    expect(ambiguous.output).toContain('计划 - 记事本');
    expect(ambiguous.output).not.toContain('targetRef=');
    expect(channel.uiaList).not.toHaveBeenCalled();

    await expect(tool.run({ target: 'uia-element', name: '保存' }, ctx)).rejects.toThrow('windowHandle');
    await expect(tool.run({ target: 'window' }, ctx)).rejects.toThrow('titleQuery');
  });

  it('不可用时如实返回原因', async () => {
    const { tool } = setup([win({ spatialRect: null })]);
    const result = await tool.run({ target: 'window', titleQuery: '记事' }, ctx);
    expect(result.output).toContain('只读观察不可用：rect-unverified');
  });

  it('自绘/虚拟化/权限不足以脱敏原因返回不可用，不输出目标坐标', async () => {
    const custom = setup([win()], [element({ controlType: 'Custom' })]);
    (custom.channel.uiaList as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      windowTitle: '无标题 - 记事本', windowHandle: '1234', elements: [], totalNodes: 1, customDrawn: true,
    });
    const customResult = await custom.tool.run({
      target: 'uia-element', windowHandle: '1234', name: 'Custom Drawn Surface',
    }, ctx);
    expect(customResult.output).toContain('只读观察不可用：custom-drawn');
    expect(customResult.output).not.toContain('矩形');

    const denied = setup();
    (denied.channel.uiaList as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('HTTP 403'), { code: 'uia_permission_denied', status: 403 }),
    );
    const deniedResult = await denied.tool.run({
      target: 'uia-element', windowHandle: '1234', name: '保存',
    }, ctx);
    expect(deniedResult.output).toContain('只读观察不可用：permission-denied');
  });

  it('area 区域筛选透传：只命中相交窗口/元素，室外返回 outside-area', async () => {
    const far = win({ handle: '5678', title: '计划 - 记事本', spatialRect: { ...spatialRect, x: 1000 } });
    const { tool, channel } = setup([win(), far], [
      element(),
      element({ runtimeId: '42.7.9', spatialRect: { ...spatialRect, x: 1000 } }),
    ]);
    const area = { x: 0, y: 100, width: 50, height: 50, space: 'dipGlobal' };
    const windowResult = await tool.run({ target: 'window', titleQuery: '记事', area }, ctx);
    expect(windowResult.output).toContain('只读观察成功');
    expect(windowResult.output).toContain('actionable=false');

    const uiaResult = await tool.run({
      target: 'uia-element', windowHandle: '1234', name: '保存', controlType: 'Button', area,
    }, ctx);
    expect(uiaResult.output).toContain('只读观察成功');
    expect(channel.uiaList).toHaveBeenCalledTimes(1);

    const outside = await tool.run({
      target: 'uia-element', windowHandle: '1234', name: '保存', area: { ...area, x: 900 },
    }, ctx);
    expect(outside.output).toContain('只读观察不可用：outside-area');
  });

  it('非法 area、非正尺寸、未知字段与额外顶层字段直接拒绝且不访问通道', async () => {
    const { tool, channel } = setup();
    const invalid: unknown[] = [
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 0, height: 10, space: 'dipGlobal' } },
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 10, height: 10, space: 'image' } },
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 10, height: 10 } },
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 10, height: 10, space: 'dipGlobal', extra: 1 } },
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 10, height: 10, space: 'dipGlobal' }, extra: 1 },
      { target: 'window', titleQuery: '记事', area: { x: 0, y: 0, width: 10, height: 10, space: 'dipGlobal', displayId: ' ' } },
    ];
    for (const args of invalid) {
      await expect(tool.run(args, ctx)).rejects.toThrow();
    }
    expect(channel.windowList).not.toHaveBeenCalled();
    expect(channel.uiaList).not.toHaveBeenCalled();
  });

  it('多义候选按确定性顺序并要求确认，带低置信度与 actionable=false，不暴露句柄', async () => {
    const back = win({ handle: '200', title: '计划 - 记事本', isForeground: false });
    const front = win({ handle: '100', title: '计划 - 记事本', isForeground: true });
    const { tool } = setup([back, front]);
    const result = await tool.run({ target: 'window', titleQuery: '计划' }, ctx);
    expect(result.output).toContain('需要用户确认（ambiguous-title，actionable=false）');
    const lines = result.output.split('\n');
    expect(lines[1]).toContain('计划 - 记事本');
    expect(lines[1]).toContain('前台');
    expect(lines[1]).toContain('置信度 0.40');
    expect(lines[2]).toContain('计划 - 记事本');
    expect(lines[2]).not.toContain('前台');
    expect(result.output).not.toContain('200');
    expect(result.output).not.toContain('100');
  });
});
