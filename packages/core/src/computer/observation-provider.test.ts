import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import {
  WindowUiaObservationProvider,
  type DesktopObservationResult,
  type ObservationChannel,
} from './observation-provider';

const spatialRect = {
  space: 'dipGlobal' as const, x: -400, y: 20, width: 800, height: 600,
  displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};

function win(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '1234', title: '无标题 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 0, y: 0, width: 800, height: 600 }, spatialRect, isForeground: true, ...overrides,
  };
}

function element(overrides: Partial<UiaElement> = {}): UiaElement {
  return {
    name: '保存', controlType: 'Button', automationId: 'save', runtimeId: '42.7.8',
    windowHandle: '1234', processId: 42, rect: { x: 10, y: 10, width: 60, height: 30 },
    spatialRect, interactable: true, ...overrides,
  };
}

function makeChannel(overrides: Partial<ObservationChannel> = {}): ObservationChannel {
  return {
    windowList: vi.fn(async () => ({ windows: [win()] })),
    uiaList: vi.fn(async () => ({
      windowTitle: '无标题 - 记事本', windowHandle: '1234', elements: [element()], totalNodes: 1,
    })),
    ...overrides,
  };
}

function makeProvider(channel: ObservationChannel = makeChannel(), now = 1000) {
  return new WindowUiaObservationProvider({ channel, now: () => now, ttlMs: 5000 });
}

function unique(result: DesktopObservationResult) {
  if (result.status !== 'unique') throw new Error(`expected unique, got ${result.status}:${result.reason}`);
  return result;
}

describe('WindowUiaObservationProvider policy and audit', () => {
  it('暂停上下文/未开启定时观察时零调用拒绝，暂停会清除短期目标', async () => {
    const channel = makeChannel();
    const provider = makeProvider(channel);
    const locked = await provider.observe({ kind: 'window', titleQuery: '记事' }, { context: { locked: true } });
    expect(locked).toMatchObject({
      status: 'unavailable', reason: 'locked', audit: {
        at: 1000, provider: 'window-uia', kind: 'foreground_metadata',
        allowed: false, reason: 'locked', result: 'unavailable',
      },
    });
    const scheduled = await provider.observe(
      { kind: 'uia-element', windowHandle: '1234', name: '保存' },
      { mode: 'scheduled' },
    );
    expect(scheduled).toMatchObject({ status: 'unavailable', reason: 'scheduled-disabled' });
    expect(channel.windowList).not.toHaveBeenCalled();
    expect(channel.uiaList).not.toHaveBeenCalled();
    const auditSnapshot = JSON.stringify(locked.audit);
    locked.audit.reason = 'tampered';
    expect(JSON.stringify(provider.recentAudit()[0])).toBe(auditSnapshot);

    const stored = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(provider.registry.get(stored.target.targetId, 1, 1000)).not.toBeNull();
    const paused = await provider.observe(
      { kind: 'window', targetId: 'w1', titleQuery: '记事' }, { context: { meeting: true } },
    );
    expect(paused).toMatchObject({ status: 'unavailable', reason: 'meeting' });
    expect(provider.registry.size).toBe(0);
  });

  it('非法 mode/查询对象/未知 kind 在运行时拒绝且不访问控制通道、不抛异常', async () => {
    const channel = makeChannel();
    const provider = makeProvider(channel);
    const badMode = await provider.observe(
      { kind: 'window', titleQuery: '记事' }, { mode: 'scheduled ' as never },
    );
    expect(badMode).toMatchObject({
      status: 'unavailable', reason: 'invalid-mode',
      audit: { allowed: false, reason: 'invalid-mode', result: 'invalid' },
    });
    expect(await provider.observe(null as never)).toMatchObject({
      status: 'unavailable', reason: 'invalid-query',
    });
    expect(await provider.observe({ kind: 'bogus' } as never)).toMatchObject({
      status: 'unavailable', reason: 'invalid-query',
    });
    expect(await provider.observe({ kind: 'window', targetId: 42, titleQuery: '记事' } as never))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    expect(await provider.observe({ kind: 'uia-element', windowHandle: '1234', name: 7 } as never))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    expect(channel.windowList).not.toHaveBeenCalled();
    expect(channel.uiaList).not.toHaveBeenCalled();
  });

  it('审计只保留枚举字段并有界，不含标题/名称/句柄/路径', async () => {
    const provider = new WindowUiaObservationProvider({
      channel: makeChannel(), now: () => 1000, auditLimit: 2,
    });
    await provider.observe({ kind: 'window', titleQuery: '记事' });
    await provider.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' });
    await provider.observe({ kind: 'window', titleQuery: '记事' });
    const audits = provider.recentAudit();
    expect(audits).toHaveLength(2);
    expect(Object.keys(audits[0]!).sort()).toEqual(['allowed', 'at', 'kind', 'provider', 'reason', 'result']);
    const serialized = JSON.stringify(audits);
    for (const secret of ['记事本', '保存', '1234', '42.7.8', 'notepad']) {
      expect(serialized).not.toContain(secret);
    }
    audits[0]!.reason = 'tampered';
    expect(provider.recentAudit()[0]!.reason).not.toBe('tampered');
  });
});

describe('WindowUiaObservationProvider window observation', () => {
  it('唯一前台窗口生成 verified 只读目标；同 targetId 重观察递增代际并更新矩形', async () => {
    let current = win();
    const channel = makeChannel({ windowList: vi.fn(async () => ({ windows: [current] })) });
    const provider = new WindowUiaObservationProvider({ channel, now: () => 1000, ttlMs: 5000 });
    const first = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(first.target).toMatchObject({
      targetId: 'w1', observationGeneration: 1, kind: 'window',
      providerIdentity: { provider: 'uia', windowHandle: '1234', processId: 42, uiaPath: 'window' },
      verificationState: 'verified', actionable: false, confidence: 0.8,
      targetRect: { space: 'dipGlobal', displayId: 'left', geometryVersion: 3 },
    });
    expect(first.audit).toMatchObject({ kind: 'foreground_metadata', result: 'success', allowed: true });
    expect(channel.uiaList).not.toHaveBeenCalled();

    current = win({ spatialRect: { ...spatialRect, x: 120 } });
    const second = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(second.target.observationGeneration).toBe(2);
    expect(second.target.targetRect?.x).toBe(120);
    expect(provider.registry.get('w1', 1, 1000)).toBeNull();
    expect(provider.registry.get('w1', 2, 1000)?.targetRect?.x).toBe(120);
  });

  it('非前台窗口保留显示矩形但降为 unverified/actionable=false', async () => {
    const provider = makeProvider(makeChannel({
      windowList: vi.fn(async () => ({ windows: [win({ isForeground: false })] })),
    }));
    const result = unique(await provider.observe({ kind: 'window', titleQuery: '记事' }));
    expect(result.target).toMatchObject({
      verificationState: 'unverified', actionable: false, confidence: 0.5,
      targetRect: { displayId: 'left' },
    });
  });

  it('缺 PID/坐标、同名多候选、空结果与旧目标失效均 fail-closed', async () => {
    const missingPid = makeProvider(makeChannel({
      windowList: vi.fn(async () => ({ windows: [win({ processId: undefined })] })),
    }));
    expect(await missingPid.observe({ kind: 'window', titleQuery: '记事' }))
      .toMatchObject({ status: 'unavailable', reason: 'identity-missing' });
    const noRect = makeProvider(makeChannel({
      windowList: vi.fn(async () => ({ windows: [win({ spatialRect: null })] })),
    }));
    expect(await noRect.observe({ kind: 'window', titleQuery: '记事' }))
      .toMatchObject({ status: 'unavailable', reason: 'rect-unverified' });

    let windows = [win(), win({ handle: '5678', title: '计划 - 记事本', isForeground: false })];
    const channel = makeChannel({ windowList: vi.fn(async () => ({ windows })) });
    const provider = new WindowUiaObservationProvider({ channel, now: () => 1000, maxCandidates: 1 });
    const ambiguous = await provider.observe({ kind: 'window', titleQuery: '记事' });
    expect(ambiguous).toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-title' });
    if (ambiguous.status !== 'needs_confirmation') throw new Error('expected confirmation');
    expect(ambiguous.candidates).toHaveLength(1);

    unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '无标题' }));
    expect(provider.registry.size).toBe(1);
    windows = [];
    const gone = await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '无标题' });
    expect(gone).toMatchObject({ status: 'unavailable', reason: 'empty' });
    expect(gone.audit.result).toBe('empty');
    expect(provider.registry.size).toBe(0);
  });

  it('通道失败或畸形响应降级为 unavailable，不抛出伪成功', async () => {
    const rejected = makeProvider(makeChannel({
      windowList: vi.fn(async () => { throw new Error('boom'); }),
    }));
    expect(await rejected.observe({ kind: 'window', titleQuery: '记事' }))
      .toMatchObject({ status: 'unavailable', reason: 'channel-unavailable' });
    const malformed = makeProvider(makeChannel({
      windowList: vi.fn(async () => ({ windows: [{ title: '坏窗口' }] } as never)),
    }));
    expect(await malformed.observe({ kind: 'window', titleQuery: '记事' }))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-response' });
  });
});

describe('WindowUiaObservationProvider read-only channel boundary', () => {
  it('源码不引用写/激活通道，运行时只访问 windowList 与 uiaList', async () => {
    const source = fs.readFileSync(new URL('./observation-provider.ts', import.meta.url), 'utf8');
    const support = fs.readFileSync(new URL('./observation-provider-support.ts', import.meta.url), 'utf8');
    for (const forbidden of [
      'windowFocus', 'appLaunch', 'mouseClick', 'mouseMove', 'mouseScroll', 'keyboardType',
      'keyboardPress', 'browserOpen', 'browserRead', 'browserSnapshot', 'browserClick',
      'browserType', 'browserClose', 'screenSnapshot', 'window_focus',
    ]) {
      expect(source).not.toContain(forbidden);
      expect(support).not.toContain(forbidden);
    }

    const calls: string[] = [];
    const forbiddenCalls: string[] = [];
    const base: Record<string, unknown> = {
      windowList: vi.fn(async () => ({ windows: [win()] })),
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', elements: [element()], totalNodes: 1,
      })),
    };
    for (const name of ['windowFocus', 'appLaunch', 'mouseClick', 'keyboardType', 'browserClick']) {
      base[name] = () => { forbiddenCalls.push(name); throw new Error('write route reached'); };
    }
    const proxied = new Proxy(base, {
      get(target, prop, receiver) {
        if (typeof prop === 'string') calls.push(prop);
        return Reflect.get(target, prop, receiver);
      },
    }) as unknown as ObservationChannel;
    const provider = makeProvider(proxied);
    await provider.observe({ kind: 'window', titleQuery: '记事' });
    await provider.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' });
    expect([...new Set(calls)].sort()).toEqual(['uiaList', 'windowList']);
    expect(forbiddenCalls).toEqual([]);
  });
});
