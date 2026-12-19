import { describe, expect, it } from 'vitest';
import {
  SpatialTargetRegistry,
  normalizeDesktopAction,
} from '@wbfm/shared/schemas';
import { createActionContext } from '../../../tools/guard/action-context';
import {
  browserIdentity,
  displaysSnapshot,
  makeBrowserTarget,
  makeTarget,
  physicalRect,
  uiaIdentity,
} from '../../../tools/computer/target-guard/__tests__/target-guard-fixtures';
import { createDesktopActionReadOnlyPorts } from '../readonly-ports';
import {
  CHANNEL_NOW,
  createFakeReadOnlyChannel,
  makeBrowserObserveResponse,
  makeChannelUiaElement,
  makeChannelWindow,
} from './channel-fixtures';

const POLICY_HASH = 'p'.repeat(64);

function uiaSetup() {
  const normalized = normalizeDesktopAction('mouse_click', { x: -1760, y: 120 });
  if (!normalized.ok) throw new Error(normalized.message);
  const context = createActionContext({
    runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
    toolName: 'mouse_click', source: 'task_loop', server: 'builtin',
    args: normalized.normalized, argsHash: normalized.argsHash, targetId: 'target-1',
    observationGeneration: 2, providerIdentity: uiaIdentity,
    action: 'mouse_click', mode: 'deferred', risk: 'high', origin: 'desktop', pathRoots: [],
    policyVersion: 'v7.10-policy-1', policyHash: POLICY_HASH,
    issuedAt: CHANNEL_NOW - 1_000, expiresAt: CHANNEL_NOW + 1_000, runGeneration: 1, stopEpoch: 1, approval: null,
  });
  const registry = new SpatialTargetRegistry();
  if (!registry.upsert(makeTarget(), 1_000).ok) throw new Error('target upsert failed');
  const fake = createFakeReadOnlyChannel();
  const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry });
  return { normalized, context, registry, fake, ports };
}

function browserSetup() {
  const normalized = normalizeDesktopAction(
    'browser_click',
    { selector: '#submit' },
    { runId: 'run-1' },
  );
  if (!normalized.ok) throw new Error(normalized.message);
  const context = createActionContext({
    runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
    toolName: 'browser_click', source: 'task_loop', server: 'builtin',
    args: normalized.normalized, argsHash: normalized.argsHash, targetId: 'target-b',
    observationGeneration: 2, providerIdentity: browserIdentity,
    action: 'browser_click', mode: 'default', risk: 'high', origin: 'http://127.0.0.1:3000', pathRoots: [],
    policyVersion: 'v7.10-policy-1', policyHash: POLICY_HASH,
    issuedAt: CHANNEL_NOW - 1_000, expiresAt: CHANNEL_NOW + 1_000, runGeneration: 1, stopEpoch: 1, approval: null,
  });
  const registry = new SpatialTargetRegistry();
  if (!registry.upsert(makeBrowserTarget(), 1_000).ok) throw new Error('browser target upsert failed');
  const fake = createFakeReadOnlyChannel();
  const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry });
  return { normalized, context, registry, fake, ports };
}

describe('v7.10 Task 4 真只读通道：revalidateTarget 接入（TR-3.1/TR-4.5）', () => {
  it('UIA 目标：真实只读通道复核成功，仅调用 windowList/uiaList/displaysList，写路由 0 调用', async () => {
    const f = uiaSetup();
    const result = await f.ports.revalidateTarget({
      context: f.context,
      normalized: f.normalized,
      route: f.normalized.route,
      now: CHANNEL_NOW,
    });
    expect(result).toEqual({ ok: true });
    expect(f.fake.mocks.windowList).toHaveBeenCalledTimes(1);
    expect(f.fake.mocks.uiaList).toHaveBeenCalledTimes(1);
    expect(f.fake.mocks.displaysList).toHaveBeenCalledTimes(1);
    expect(f.fake.mocks.uiaList.mock.calls[0]![0]).toMatchObject({
      windowHandle: '100',
      maxNodes: 500,
    });
    for (const spy of Object.values(f.fake.writeSpies)) expect(spy).not.toHaveBeenCalled();
    // 只读复核不写 registry、不递增代际
    expect(f.registry.list(CHANNEL_NOW)).toHaveLength(1);
    expect(f.registry.get('target-1', 2, CHANNEL_NOW)?.observationGeneration).toBe(2);
  });

  it('UIA 目标：矩形变化/最小化/显示几何版本变化/未登记目标均 fail-closed', async () => {
    const moved = uiaSetup();
    moved.fake.mocks.uiaList.mockResolvedValue({
      windowTitle: '目标窗口',
      windowHandle: '100',
      totalNodes: 2,
      elements: [makeChannelUiaElement({ spatialRect: { ...physicalRect, x: physicalRect.x + 10 } })],
    });
    expect(
      await moved.ports.revalidateTarget({
        context: moved.context, normalized: moved.normalized, route: moved.normalized.route, now: CHANNEL_NOW,
      }),
    ).toEqual({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });

    const minimized = uiaSetup();
    minimized.fake.mocks.windowList.mockResolvedValue({
      windows: [makeChannelWindow({ isMinimized: true })],
    });
    expect(
      await minimized.ports.revalidateTarget({
        context: minimized.context, normalized: minimized.normalized, route: minimized.normalized.route, now: CHANNEL_NOW,
      }),
    ).toEqual({ ok: false, reasonCode: 'WINDOW_MINIMIZED' });

    const displayChanged = uiaSetup();
    displayChanged.fake.mocks.displaysList.mockResolvedValue({
      ...displaysSnapshot,
      geometryVersion: displaysSnapshot.geometryVersion + 1,
    });
    expect(
      await displayChanged.ports.revalidateTarget({
        context: displayChanged.context, normalized: displayChanged.normalized,
        route: displayChanged.normalized.route, now: CHANNEL_NOW,
      }),
    ).toEqual({ ok: false, reasonCode: 'GEOMETRY_VERSION_MISMATCH' });

    const emptyRegistry = new SpatialTargetRegistry();
    const fake = createFakeReadOnlyChannel();
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry: emptyRegistry });
    expect(
      await ports.revalidateTarget({
        context: moved.context, normalized: moved.normalized, route: moved.normalized.route, now: CHANNEL_NOW,
      }),
    ).toEqual({ ok: false, reasonCode: 'TARGET_EXPIRED' });
    expect(fake.mocks.windowList).not.toHaveBeenCalled();
    expect(fake.mocks.uiaList).not.toHaveBeenCalled();
    expect(fake.mocks.displaysList).not.toHaveBeenCalled();
  });

  it('browser-dom 目标：browserObserve 成功复核；页面代际变化返回 DOM_NAVIGATED，且写路由 0 调用', async () => {
    const f = browserSetup();
    const ok = await f.ports.revalidateTarget({
      context: f.context,
      normalized: f.normalized,
      route: f.normalized.route,
      now: CHANNEL_NOW,
    });
    expect(ok).toEqual({ ok: true });
    expect(f.fake.mocks.browserObserve).toHaveBeenCalledWith(
      { runId: 'run-1', maxElements: 200 },
      undefined,
    );
    expect(f.fake.mocks.uiaList).not.toHaveBeenCalled();
    for (const spy of Object.values(f.fake.writeSpies)) expect(spy).not.toHaveBeenCalled();

    const navigated = browserSetup();
    navigated.fake.mocks.browserObserve.mockResolvedValue(
      makeBrowserObserveResponse({ pageGeneration: 4 }),
    );
    expect(
      await navigated.ports.revalidateTarget({
        context: navigated.context, normalized: navigated.normalized,
        route: navigated.normalized.route, now: CHANNEL_NOW,
      }),
    ).toEqual({ ok: false, reasonCode: 'DOM_NAVIGATED' });
  });
});
