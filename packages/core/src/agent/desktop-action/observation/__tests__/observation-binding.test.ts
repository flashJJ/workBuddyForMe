import { describe, expect, it } from 'vitest';
import type {
  BrowserObserveResponse,
  SpatialRect,
  SpatialTarget,
  WindowInfo,
} from '@wbfm/shared/schemas';
import { BrowserDomObservationProvider } from '../../../../computer/browser-observation/provider';
import { WindowUiaObservationProvider } from '../../../../computer/observation-provider';
import type { ToolResult } from '../../../../tools/types';
import {
  DesktopObservationBinder,
  deriveDesktopTargetFromObservation,
  mergeDesktopObservation,
  resolveTaskLoopDesktopTarget,
  snapshotFromDesktopObservation,
  updateTaskLoopObservation,
  type DesktopObservationSnapshot,
} from '../index';

const physicalRect = (x: number, y: number, width: number, height: number): SpatialRect => ({
  space: 'physicalGlobal', x, y, width, height,
  displayId: 'main', scaleFactor: 1.25, geometryVersion: 3, observedAt: 1000,
});

function uiaWindowTarget(now = 1000): SpatialTarget {
  return {
    targetId: 'uia:100', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '100', processId: 42, uiaPath: 'window' },
    kind: 'window', verificationState: 'verified', actionable: false, confidence: 0.8,
    targetRect: physicalRect(10, 20, 800, 600), approachAnchor: null,
    observedAt: now, expiresAt: now + 5000,
  };
}

function uiaButtonTarget(now = 1000): SpatialTarget {
  return {
    targetId: 'uia:edit', observationGeneration: 7,
    providerIdentity: { provider: 'uia', windowHandle: '100', processId: 42, uiaPath: '42.1.2' },
    kind: 'text', verificationState: 'verified', actionable: false, confidence: 0.8,
    targetRect: physicalRect(100, 120, 200, 40), approachAnchor: null,
    observedAt: now, expiresAt: now + 5000,
  };
}

function browserSnapshot(): DesktopObservationSnapshot {
  const provider = new BrowserDomObservationProvider({ now: () => 1000, ttlMs: 5000 });
  const response: BrowserObserveResponse = {
    ok: true, frameId: 'main', pageGeneration: 5, coordinateMapping: 'screen',
    elements: [
      {
        elementRef: 'g5:aaaaaaaaaaaaaaaa', role: 'button', name: '提交订单',
        textSummary: '提交订单', rect: { x: 0, y: 0, width: 10, height: 10 }, visible: true,
        spatialRect: physicalRect(100, 100, 80, 30),
      },
      {
        elementRef: 'g5:bbbbbbbbbbbbbbbb', role: 'textbox', name: '姓名',
        textSummary: '请输入姓名', rect: { x: 0, y: 0, width: 10, height: 10 }, visible: true,
        spatialRect: physicalRect(100, 140, 120, 30),
      },
      {
        elementRef: 'g5:cccccccccccccccc', role: 'button', name: '提交',
        rect: { x: 0, y: 0, width: 10, height: 10 }, visible: true,
        spatialRect: physicalRect(100, 180, 80, 30),
      },
    ],
  };
  const targets = provider.register('run-1', response);
  return snapshotFromDesktopObservation({ targets }, 1000)!;
}

describe('v7.10 Task 4：观察快照与参数↔目标绑定', () => {
  it('快照合并按 targetId 去重且最新在前；非法条目丢弃', () => {
    const first = snapshotFromDesktopObservation({
      targets: [{ target: uiaWindowTarget(), label: '记事本' }],
    }, 1000)!;
    const next = snapshotFromDesktopObservation({
      targets: [{ target: uiaButtonTarget() }, { bogus: true } as never],
    }, 1500)!;
    const merged = mergeDesktopObservation(first, next)!;
    expect(merged.entries.map((entry) => entry.target.targetId)).toEqual(['uia:edit', 'uia:100']);
    expect(snapshotFromDesktopObservation({ targets: [] }, 1000)).toBeNull();
    expect(mergeDesktopObservation(first, null)).toBe(first);
  });

  it('mouse_click 只绑定包含点击点的 physicalGlobal 矩形（元素优先于窗口），不猜 dip/image/未验证/过期', () => {
    const snapshot: DesktopObservationSnapshot = {
      observedAt: 1000,
      entries: [
        { target: uiaButtonTarget(), uiaPath: '42.1.2' },
        { target: uiaWindowTarget(), label: '记事本', uiaPath: 'window' },
      ],
    };
    const target = deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 150, y: 140 }, runId: 'run-1',
      observation: snapshot, now: 1000,
    });
    expect(target).toMatchObject({
      targetId: 'uia:edit', generation: 7, source: 'uia',
      providerIdentity: { provider: 'uia', uiaPath: '42.1.2' },
    });
    // 只落在窗口内 → 绑定窗口
    expect(deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 500, y: 400 }, runId: 'run-1',
      observation: snapshot, now: 1000,
    })).toMatchObject({ targetId: 'uia:100' });
    // 窗口外 → null
    expect(deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 5000, y: 4000 }, runId: 'run-1',
      observation: snapshot, now: 1000,
    })).toBeNull();
    // TTL 过期 → null
    expect(deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 150, y: 140 }, runId: 'run-1',
      observation: snapshot, now: 6000,
    })).toBeNull();
    // 未验证目标与 dipGlobal 矩形不参与绑定
    const unverified = { ...uiaButtonTarget(), verificationState: 'unverified' as const };
    const dip = { ...uiaButtonTarget(), targetId: 'dip', targetRect: { ...physicalRect(0, 0, 50, 50), space: 'dipGlobal' as const } };
    expect(deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 10, y: 10 }, runId: 'run-1',
      observation: { observedAt: 1000, entries: [{ target: unverified }, { target: dip }] }, now: 1000,
    })).toBeNull();
    // 伪造受信任字段 → 规范化失败 → null
    expect(deriveDesktopTargetFromObservation({
      toolName: 'mouse_click', rawArgs: { x: 150, y: 140, runId: 'spoof' }, runId: 'run-1',
      observation: snapshot, now: 1000,
    })).toBeNull();
  });

  it('window_focus / keyboard_type 绑定窗口句柄或标题与最近 UIA 文本元素', () => {
    const snapshot: DesktopObservationSnapshot = {
      observedAt: 1000,
      entries: [
        { target: uiaButtonTarget(), uiaPath: '42.1.2', role: 'Edit', label: '姓名' },
        { target: uiaWindowTarget(), uiaPath: 'window', windowHandle: '100', label: '说明 - 记事本' },
      ],
    };
    expect(deriveDesktopTargetFromObservation({
      toolName: 'window_focus', rawArgs: { handle: '100' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({ targetId: 'uia:100', generation: 4 });
    expect(deriveDesktopTargetFromObservation({
      toolName: 'window_focus', rawArgs: { title: '记事本' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({ targetId: 'uia:100' });
    expect(deriveDesktopTargetFromObservation({
      toolName: 'window_focus', rawArgs: { handle: '999' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toBeNull();
    expect(deriveDesktopTargetFromObservation({
      toolName: 'keyboard_type', rawArgs: { text: '张三' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({ targetId: 'uia:edit' });
    expect(deriveDesktopTargetFromObservation({
      toolName: 'keyboard_type', rawArgs: { text: '张三' }, runId: 'run-1',
      observation: { observedAt: 1000, entries: [{ target: uiaWindowTarget(), uiaPath: 'window' }] }, now: 1000,
    })).toBeNull();
  });

  it('browser_click/type 按受信任 runId 与唯一文本命中绑定；selector-only/歧义/跨 run 不绑定', () => {
    const snapshot = browserSnapshot();
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_click', rawArgs: { text: '提交订单' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({
      targetId: expect.any(String), source: 'browser-dom',
      providerIdentity: { provider: 'browser-dom', runId: 'run-1', frameId: 'main', pageGeneration: 5 },
    });
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_type', rawArgs: { text: '姓名', value: '张三' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({ generation: 1 });
    // 精确名称唯一命中优先（"提交" ≠ "提交订单"）
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_click', rawArgs: { text: '提交' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toMatchObject({ providerIdentity: { elementRef: 'g5:cccccccccccccccc' } });
    // 子串同时命中多个元素 → 歧义 → null
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_click', rawArgs: { text: '提' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toBeNull();
    // selector-only 无可靠映射 → fail-closed
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_click', rawArgs: { selector: '#submit' }, runId: 'run-1', observation: snapshot, now: 1000,
    })).toBeNull();
    // 跨 run 不绑定
    expect(deriveDesktopTargetFromObservation({
      toolName: 'browser_click', rawArgs: { text: '提交订单' }, runId: 'run-2', observation: snapshot, now: 1000,
    })).toBeNull();
  });

  it('binder 记录/清空与显式 desktopTarget 优先', () => {
    const binder = new DesktopObservationBinder();
    const observeResult: ToolResult = {
      ok: true, output: 'ok', summary: 'ok',
      desktopObservation: { targets: [{ target: uiaWindowTarget(), label: '记事本', uiaPath: 'window' }] },
    };
    updateTaskLoopObservation(binder, 'desktop_observe', observeResult);
    expect(binder.derive({
      toolName: 'mouse_click', rawArgs: { x: 100, y: 100 }, runId: 'run-1', now: 1000,
    })?.targetId).toBe('uia:100');
    // 桌面写执行后清空旧观察
    updateTaskLoopObservation(binder, 'mouse_click', { ok: true, output: '', summary: '' });
    expect(binder.derive({
      toolName: 'mouse_click', rawArgs: { x: 100, y: 100 }, runId: 'run-1', now: 1000,
    })).toBeNull();
    // 显式服务端目标优先于观察派生
    expect(resolveTaskLoopDesktopTarget(binder, { targetId: 'explicit', generation: 9 }, {
      toolName: 'mouse_click', args: { x: 1, y: 2 }, runId: 'run-1',
    })).toEqual({ targetId: 'explicit', generation: 9 });
  });

  it('desktop_observe 真实提供者观察结果通过 meta 携带绑定标签', async () => {
    const win: WindowInfo = {
      handle: '100', title: '测试 - 记事本', processName: 'notepad', processId: 42,
      rect: { x: 10, y: 20, width: 800, height: 600 },
      spatialRect: physicalRect(10, 20, 800, 600), isForeground: true,
    };
    const provider = new WindowUiaObservationProvider({
      channel: {
        windowList: async () => ({ windows: [win] }),
        uiaList: async () => ({ windowTitle: win.title, windowHandle: win.handle, elements: [], totalNodes: 0 }),
      },
      now: () => 1000, ttlMs: 5000,
    });
    const observed = await provider.observe({ kind: 'window', titleQuery: '测试' });
    expect(observed).toMatchObject({
      status: 'unique',
      meta: { label: '测试 - 记事本' },
      target: { targetId: 'window:100', observationGeneration: 1 },
    });
  });
});
