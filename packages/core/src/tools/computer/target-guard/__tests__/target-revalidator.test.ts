import { describe, expect, it, vi } from 'vitest';
import {
  SpatialTargetRegistry,
  normalizeDesktopAction,
} from '@wbfm/shared/schemas';
import { AttemptGrantStore, TicketStore } from '../../../../services/action-tickets/index';
import { createActionContext } from '../../../guard/action-context';
import { authorizeDesktopExecution } from '../../../guard/desktop-execution-authorizer';
import type { ActionTargetReobserveRequest } from '../action-target-types';
import { createDesktopActionTargetRevalidator } from '../target-revalidator';
import {
  NOW,
  dipRect,
  displaysSnapshot,
  makeObserved,
  makeTarget,
  uiaIdentity,
  physicalRect,
} from './target-guard-fixtures';

const POLICY_HASH = 'p'.repeat(64);

function setup(options: { observedRect?: typeof physicalRect | null } = {}) {
  const registry = new SpatialTargetRegistry();
  const stored = registry.upsert(makeTarget(), 1_000);
  if (!stored.ok) throw new Error('fixture upsert failed');
  const observed = makeObserved({
    rect: options.observedRect === undefined ? physicalRect : options.observedRect,
  });
  const reobserve = vi.fn(async (_request: ActionTargetReobserveRequest) => ({
    ok: true as const,
    snapshot: observed,
  }));
  const normalizedResult = normalizeDesktopAction('mouse_click', { x: -1760, y: 120 });
  if (!normalizedResult.ok) throw new Error(normalizedResult.message);
  const normalized = normalizedResult;
  const context = createActionContext({
    runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
    toolName: 'mouse_click', source: 'task_loop', server: 'builtin',
    args: normalized.normalized, argsHash: normalized.argsHash, targetId: 'target-1',
    observationGeneration: 2, providerIdentity: uiaIdentity,
    action: 'mouse_click', mode: 'deferred', risk: 'high', origin: 'desktop', pathRoots: [],
    policyVersion: 'v7.10-policy-1', policyHash: POLICY_HASH,
    issuedAt: NOW - 1_000, expiresAt: NOW + 1_000, runGeneration: 1, stopEpoch: 1,
    approval: { approvedBy: 'user', scope: 'call' },
  });
  const revalidator = createDesktopActionTargetRevalidator({
    registry,
    reobserve: { uia: reobserve },
    getDisplays: () => displaysSnapshot,
  });
  return { registry, stored: stored.target, reobserve, normalized, context, revalidator };
}

describe('v7.10 Task 3：目标复核与 Task 2 authorizeDesktopExecution 桥接', () => {
  it('复核成功返回 ok 且不写 registry/不递增 generation/不消耗授权', async () => {
    const f = setup();
    expect(await f.revalidator({
      context: f.context, normalized: f.normalized, route: f.normalized.route, now: NOW,
    })).toEqual({ ok: true });
    expect(f.reobserve).toHaveBeenCalledTimes(1);
    expect(f.reobserve.mock.calls[0]?.[0]).toMatchObject({
      targetId: 'target-1', targetKind: 'button', expectedGeneration: 2, toolName: 'mouse_click',
    });
    expect(f.registry.get('target-1', 2, NOW)).toMatchObject({ observationGeneration: 2 });
    expect(f.registry.list(NOW)).toHaveLength(1);
  });

  it('矩形变化/目标过期/旧代际/不支持的 provider/观察异常返回明确原因', async () => {
    const moved = setup({ observedRect: { ...physicalRect, x: -1790 } });
    expect(await moved.revalidator({
      context: moved.context, normalized: moved.normalized, route: moved.normalized.route, now: NOW,
    })).toEqual({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });

    const expired = setup();
    expect(await expired.revalidator({
      context: expired.context, normalized: expired.normalized, route: expired.normalized.route,
      now: 20_000,
    })).toEqual({ ok: false, reasonCode: 'TARGET_EXPIRED' });

    const newer = setup();
    const upsert = newer.registry.upsert(
      makeTarget({ observationGeneration: 3, providerIdentity: uiaIdentity }),
      2_000,
    );
    expect(upsert.ok).toBe(true);
    expect(await newer.revalidator({
      context: newer.context, normalized: newer.normalized, route: newer.normalized.route, now: NOW,
    })).toEqual({ ok: false, reasonCode: 'TARGET_GENERATION_MISMATCH' });

    const unsupported = setup();
    const shellIdentity = {
      provider: 'shell' as const, itemId: 'item-1', shellPathHash: 'a'.repeat(64),
    };
    const shellTarget = makeTarget({
      providerIdentity: shellIdentity,
      targetRect: { ...physicalRect },
    });
    const unsupportedRev = createDesktopActionTargetRevalidator({
      resolveTarget: () => shellTarget,
      reobserve: { uia: vi.fn() },
    });
    expect(await unsupportedRev({
      context: unsupported.context, normalized: unsupported.normalized,
      route: unsupported.normalized.route, now: NOW,
    })).toEqual({ ok: false, reasonCode: 'UNSUPPORTED_PROVIDER' });

    const throwing = setup();
    const throwingRev = createDesktopActionTargetRevalidator({
      registry: throwing.registry,
      reobserve: { uia: async () => { throw new Error('boom'); } },
    });
    expect(await throwingRev({
      context: throwing.context, normalized: throwing.normalized,
      route: throwing.normalized.route, now: NOW,
    })).toEqual({ ok: false, reasonCode: 'TARGET_RECHECK_UNAVAILABLE' });
  });

  it('目标为 DIP 坐标且缺少显示器快照时拒绝（不混用 scaleFactor/负原点）', async () => {
    const registry = new SpatialTargetRegistry();
    const target = makeTarget({ targetRect: dipRect });
    expect(registry.upsert(target, 1_000).ok).toBe(true);
    const revalidator = createDesktopActionTargetRevalidator({
      registry,
      reobserve: { uia: async () => ({ ok: true, snapshot: makeObserved({ rect: dipRect }) }) },
    });
    const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
    if (!normalized.ok) throw new Error('normalize');
    const context = createActionContext({
      runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
      toolName: 'mouse_click', source: 'task_loop', server: 'builtin',
      args: normalized.normalized, argsHash: normalized.argsHash, targetId: 'target-1',
      observationGeneration: 2, providerIdentity: uiaIdentity,
      action: 'mouse_click', mode: 'deferred', risk: 'high', origin: 'desktop', pathRoots: [],
      policyVersion: 'v7.10-policy-1', policyHash: POLICY_HASH,
      issuedAt: NOW - 1_000, expiresAt: NOW + 1_000, runGeneration: 1, stopEpoch: 1,
      approval: null,
    });
    expect(await revalidator({
      context, normalized, route: normalized.route, now: NOW,
    })).toEqual({ ok: false, reasonCode: 'DISPLAY_UNAVAILABLE' });
  });

  it('接入 authorizeDesktopExecution：复核通过才 CAS+签票；目标移动在 commit 前拒绝并取消 grant', async () => {
    const prepare = async (options?: { observedRect?: typeof physicalRect | null }) => {
      const f = setup(options);
      const grantStore = new AttemptGrantStore({ now: () => NOW });
      const ticketStore = new TicketStore({ now: () => NOW, generateTicketId: () => 'ticket-target-1' });
      grantStore.prepare({
        grantId: 'grant-1', runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1',
        toolName: 'mouse_click', route: f.normalized.route, targetId: 'target-1',
        observationGeneration: 2, policyHash: POLICY_HASH, runGeneration: 1, stopEpoch: 1,
        argsHash: f.normalized.argsHash, issuedAt: NOW - 1_000, expiresAt: NOW + 10_000,
      });
      grantStore.approve('grant-1');
      const deps = {
        attemptGrants: grantStore,
        ticketStore,
        revalidateTarget: f.revalidator,
        getRunState: () => ({ stopped: false, stopEpoch: 1, runGeneration: 1 }),
      };
      return { f, grantStore, ticketStore, deps };
    };
    const ok = await prepare();
    const authorized = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: { x: -1760, y: 120 }, context: ok.f.context,
      deps: ok.deps, now: NOW,
    });
    expect(authorized).toMatchObject({ ok: true, ticket: { route: '/input/mouse-click', state: 'issued' } });
    expect(ok.grantStore.get('grant-1')?.state).toBe('ticket_issued');

    const moved = await prepare({ observedRect: { ...physicalRect, x: -1780 } });
    const issueSpy = vi.spyOn(moved.ticketStore, 'issue');
    const denied = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: { x: -1760, y: 120 }, context: moved.f.context,
      deps: moved.deps, now: NOW,
    });
    expect(denied).toMatchObject({
      ok: false, errorCode: 'desktop_target_recheck_failed', reasonCode: 'TARGET_RECT_CHANGED',
    });
    expect(moved.grantStore.get('grant-1')?.state).toBe('cancelled');
    expect(issueSpy).not.toHaveBeenCalled();
  });
});
