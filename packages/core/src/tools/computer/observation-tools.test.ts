import { describe, expect, it, vi } from 'vitest';
import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import { WindowUiaObservationProvider } from '../../computer/observation-provider';
import type { ToolContext } from '../types';
import { createDesktopObserveTool } from './observation-tools';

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
  return { tool: createDesktopObserveTool(provider), provider, channel };
}

describe('desktop_observe 只读工具入口', () => {
  it('窗口/UIA 唯一观察只返回脱敏摘要与 actionable=false', async () => {
    const { tool, channel } = setup();
    const observed = await tool.run({ target: 'window', titleQuery: '记事', targetId: 'w1' }, ctx);
    expect(observed.ok).toBe(true);
    expect(observed.output).toContain('actionable=false');
    expect(observed.output).toContain('只读观察成功');
    expect(observed.output).not.toContain('记事本');
    expect(observed.output).not.toContain('1234');

    const elementResult = await tool.run({
      target: 'uia-element', windowHandle: '1234', name: '保存', controlType: 'Button',
    }, ctx);
    expect(elementResult.output).toContain('button');
    expect(channel.uiaList).toHaveBeenCalledTimes(1);
  });

  it('同名多候选要求确认，缺参/非法组合拒绝且不调用通道', async () => {
    const { tool, channel } = setup([win(), win({ handle: '5678', title: '计划 - 记事本' })]);
    const ambiguous = await tool.run({ target: 'window', titleQuery: '记事' }, ctx);
    expect(ambiguous.output).toContain('需要用户确认');
    expect(ambiguous.output).toContain('无标题 - 记事本');
    expect(ambiguous.output).toContain('计划 - 记事本');
    expect(channel.uiaList).not.toHaveBeenCalled();

    await expect(tool.run({ target: 'uia-element', name: '保存' }, ctx)).rejects.toThrow('windowHandle');
    await expect(tool.run({ target: 'window' }, ctx)).rejects.toThrow('titleQuery');
  });

  it('不可用时如实返回原因', async () => {
    const { tool } = setup([win({ spatialRect: null })]);
    const result = await tool.run({ target: 'window', titleQuery: '记事' }, ctx);
    expect(result.output).toContain('只读观察不可用：rect-unverified');
  });
});
