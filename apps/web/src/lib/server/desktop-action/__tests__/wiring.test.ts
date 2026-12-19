import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopRunControlRegistry } from '@wbfm/core/services';
import { getDesktopActionRuntime } from '@wbfm/core/agent';
import {
  cancelWebDesktopActionRun,
  createDesktopActionRedeemRecheck,
  getWebDesktopActionRuntime,
  resetWebDesktopActionForTest,
} from '../index';
import {
  failClosedRedeemRecheck,
  getActionTicketRedeemRecheck,
  getActionTicketStore,
  setActionTicketRedeemRecheck,
} from '../../internal';

describe('v7.10 Task 4：web 容器级只读端口 + 真实写 dispatch 装配', () => {
  afterEach(() => {
    resetWebDesktopActionForTest();
  });

  it('装配唯一运行时：复用共享 TicketStore/只读端口/真实 dispatch，并注册全局 host runtime', () => {
    const runtime = getWebDesktopActionRuntime();
    expect(runtime.ticketStore).toBe(getActionTicketStore());
    expect(typeof runtime.dispatch).toBe('function');
    expect(typeof runtime.revalidateTarget).toBe('function');
    expect(typeof runtime.verifier).toBe('function');
    expect(runtime.attemptGrants).toBeTruthy();
    expect(getDesktopActionRuntime()).toBe(runtime);
    expect(getWebDesktopActionRuntime()).toBe(runtime);
    expect(getActionTicketRedeemRecheck()).not.toBe(failClosedRedeemRecheck);
    expect(() => cancelWebDesktopActionRun('run-missing')).not.toThrow();
  });

  it('在线 redeem 复核：目标仍登记且 verified 才 allow；缺失/过期/未 verified/无 registry fail-closed', () => {
    const now = 1_000;
    const verifiedTarget = { targetId: 't1', observationGeneration: 2, verificationState: 'verified' };
    const registry = {
      get: vi.fn((targetId: string, generation: number, time: number) =>
        targetId === 't1' && generation === 2 && time === now ? verifiedTarget : undefined,
      ),
    } as never;
    const recheck = createDesktopActionRedeemRecheck({ registry, now: () => now });
    const ticket = { targetId: 't1', observationGeneration: 2 } as never;
    expect(recheck(ticket)).toEqual({ ok: true });
    expect(recheck({ targetId: 't1', observationGeneration: 3 } as never)).toEqual({
      ok: false,
      reasonCode: 'TARGET_STALE',
    });
    expect(recheck({ targetId: 't-other', observationGeneration: 2 } as never)).toEqual({
      ok: false,
      reasonCode: 'TARGET_STALE',
    });

    const staleRegistry = {
      get: () => ({ ...verifiedTarget, verificationState: 'stale' }),
    } as never;
    expect(
      createDesktopActionRedeemRecheck({ registry: staleRegistry, now: () => now })(ticket),
    ).toEqual({ ok: false, reasonCode: 'TARGET_STALE' });
    expect(createDesktopActionRedeemRecheck({ registry: null, now: () => now })(ticket)).toEqual({
      ok: false,
      reasonCode: 'RECHECK_FAILED',
    });
  });

  it('在线 redeem 复核包含停播代际：stop/stopAll 后拒绝，旧代际 release 不误伤新代际', () => {
    const now = 1_000;
    const registry = {
      get: () => ({ targetId: 't1', observationGeneration: 2, verificationState: 'verified' }),
    } as never;
    const runControl = new DesktopRunControlRegistry();
    const initial = runControl.beginRun('run-1');
    const ticket = {
      ticketId: 'tk-1', runId: 'run-1', runGeneration: initial.runGeneration,
      stopEpoch: initial.stopEpoch, targetId: 't1', observationGeneration: 2,
    } as never;
    const recheck = createDesktopActionRedeemRecheck({ registry, runControl, now: () => now });
    expect(recheck(ticket)).toEqual({ ok: true });

    runControl.stopRun('run-1');
    expect(recheck(ticket)).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    expect(recheck({ ...(ticket as Record<string, unknown>), runGeneration: 2 } as never))
      .toEqual({ ok: false, reasonCode: 'GENERATION_MISMATCH' });

    // stopAll 同样让旧票失效
    const second = runControl.beginRun('run-2');
    expect(recheck({
      ticketId: 'tk-2', runId: 'run-2', runGeneration: second.runGeneration,
      stopEpoch: second.stopEpoch, targetId: 't1', observationGeneration: 2,
    } as never)).toEqual({ ok: true });
    runControl.stopAll();
    expect(recheck({
      ticketId: 'tk-2', runId: 'run-2', runGeneration: second.runGeneration,
      stopEpoch: second.stopEpoch, targetId: 't1', observationGeneration: 2,
    } as never)).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });

    // 容器装配的全局复核使用同一 runControl
    resetWebDesktopActionForTest();
    getWebDesktopActionRuntime({ runControl });
    expect(runControl.get('run-1')).not.toBeNull();
    expect(
      getActionTicketRedeemRecheck()({
        ticketId: 'tk-x', runId: 'run-1', runGeneration: 1, stopEpoch: 1,
        targetId: 't1', observationGeneration: 2,
      } as never),
    ).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
  });

  it('复核注册动态生效并可重置回 fail-closed（测试/关闭不残留生产复核）', () => {
    const custom = vi.fn(() => ({ ok: true as const }));
    setActionTicketRedeemRecheck(custom);
    expect(getActionTicketRedeemRecheck()).toBe(custom);
    setActionTicketRedeemRecheck(null);
    expect(getActionTicketRedeemRecheck()).toBe(failClosedRedeemRecheck);

    getWebDesktopActionRuntime();
    expect(getActionTicketRedeemRecheck()).not.toBe(failClosedRedeemRecheck);
    resetWebDesktopActionForTest();
    expect(getActionTicketRedeemRecheck()).toBe(failClosedRedeemRecheck);
    expect(getDesktopActionRuntime()).toBeNull();
  });
});
