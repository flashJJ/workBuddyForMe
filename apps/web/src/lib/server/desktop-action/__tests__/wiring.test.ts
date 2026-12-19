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
    const passRunControl = { checkTicket: () => ({ ok: true as const }) };
    const recheck = createDesktopActionRedeemRecheck({ registry, runControl: passRunControl, now: () => now });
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
      createDesktopActionRedeemRecheck({ registry: staleRegistry, runControl: passRunControl, now: () => now })(ticket),
    ).toEqual({ ok: false, reasonCode: 'TARGET_STALE' });
    expect(
      createDesktopActionRedeemRecheck({ registry: null, runControl: passRunControl, now: () => now })(ticket),
    ).toEqual({
      ok: false,
      reasonCode: 'RECHECK_FAILED',
    });
  });

  it('v7.10 P2-4：复核闭包动态读取 runControl、缺失或未登记 runId fail-closed', () => {
    const now = 1_000;
    const registry = { get: () => undefined } as never;
    const derivedTicket = {
      ticketId: 'tk-dyn', runId: 'run-dyn', runGeneration: 1, stopEpoch: 1,
      route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 0,
    } as never;
    // 显式无 runControl → fail-closed
    expect(createDesktopActionRedeemRecheck({ registry, runControl: null, now: () => now })(derivedTicket))
      .toEqual({ ok: false, reasonCode: 'RUN_NOT_REGISTERED' });
    // 先无 runControl 构造运行时 → 全局复核 fail-closed；随后注入 runControl，既有闭包动态生效
    const runtime = getWebDesktopActionRuntime();
    expect(getActionTicketRedeemRecheck()(derivedTicket))
      .toEqual({ ok: false, reasonCode: 'RUN_NOT_REGISTERED' });
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-dyn');
    expect(getWebDesktopActionRuntime({ runControl })).toBe(runtime);
    const liveTicket = {
      ...(derivedTicket as Record<string, unknown>),
      runGeneration: state.runGeneration, stopEpoch: state.stopEpoch,
    } as never;
    expect(getActionTicketRedeemRecheck()(liveTicket)).toEqual({ ok: true });
    // 未登记 runId fail-closed；已登记 chat/flow 入口放行，stop 后拒绝
    expect(getActionTicketRedeemRecheck()({
      ...(liveTicket as Record<string, unknown>), runId: 'chat-unregistered',
    } as never)).toEqual({ ok: false, reasonCode: 'RUN_NOT_REGISTERED' });
    const chat = runControl.beginRun('chat-registered');
    const chatTicket = {
      ...(liveTicket as Record<string, unknown>), runId: 'chat-registered',
      runGeneration: chat.runGeneration, stopEpoch: chat.stopEpoch,
    } as never;
    expect(getActionTicketRedeemRecheck()(chatTicket)).toEqual({ ok: true });
    runControl.stopRun('chat-registered');
    expect(getActionTicketRedeemRecheck()(chatTicket))
      .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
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

  it('服务端派生目标（app_launch/browser_open）redeem 可无 registry 登记项，停止代际仍优先拒绝', () => {
    const now = 1_000;
    const registry = { get: () => undefined } as never;
    const runControl = new DesktopRunControlRegistry();
    const run = runControl.beginRun('run-d');
    const recheck = createDesktopActionRedeemRecheck({ registry, runControl, now: () => now });
    const base = {
      ticketId: 'tk-d', runId: 'run-d', runGeneration: run.runGeneration, stopEpoch: run.stopEpoch,
    };
    expect(recheck({
      ...base, route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 0,
    } as never)).toEqual({ ok: true });
    expect(recheck({
      ...base, route: '/browser/open', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0,
    } as never)).toEqual({ ok: true });
    expect(recheck({
      ...base, route: '/input/mouse-click', targetId: 'mouse_click:desktop', observationGeneration: 0,
    } as never)).toEqual({ ok: false, reasonCode: 'TARGET_STALE' });
    expect(recheck({
      ...base, route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 1,
    } as never)).toEqual({ ok: false, reasonCode: 'TARGET_STALE' });
    expect(recheck({
      ...base, route: '/browser/close', targetId: 'browser:session', observationGeneration: 0,
    } as never)).toEqual({ ok: false, reasonCode: 'TARGET_STALE' });
    runControl.stopRun('run-d');
    expect(recheck({
      ...base, route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 0,
    } as never)).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
  });

  it('运行时执行前复核对派生目标放行，空间动作仍走 registry（缺失拒绝）', async () => {
    const runtime = getWebDesktopActionRuntime();
    expect(await runtime.revalidateTarget!({
      context: { toolName: 'app_launch', targetId: 'app:notepad.exe', observationGeneration: 0 },
      normalized: { normalized: { target: 'notepad.exe', args: [] } },
    } as never)).toEqual({ ok: true });
    expect(await runtime.revalidateTarget!({
      context: { toolName: 'browser_open', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0 },
      normalized: { normalized: { url: 'http://127.0.0.1:1/p', runId: 'r1' } },
    } as never)).toEqual({ ok: true });
    expect(await runtime.revalidateTarget!({
      context: { toolName: 'app_launch', targetId: 'app:notepad.exe', observationGeneration: 0 },
      normalized: { normalized: { target: 'calc.exe', args: [] } },
    } as never)).toMatchObject({ ok: false });
    expect(await runtime.revalidateTarget!({
      context: { toolName: 'mouse_click', targetId: 'mouse_click:desktop', observationGeneration: 0 },
      normalized: { normalized: { x: 1, y: 2, button: 'left', double: false } },
    } as never)).toMatchObject({ ok: false });
  });

  it('跨模块副本共享：Next 多 route chunk 重置模块后仍读同一 TicketStore / 复核 / 运行时', async () => {
    getWebDesktopActionRuntime();
    vi.resetModules();
    const freshStore = await import('../../internal/action-ticket-store');
    const freshRedeem = await import('../../internal/internal-action-ticket-redeem');
    const freshRuntime = await import('../index');
    const runtime = freshRuntime.getWebDesktopActionRuntime();
    expect(runtime.ticketStore).toBe(freshStore.getActionTicketStore());
    expect(runtime.ticketStore).toBe(getActionTicketStore());
    expect(freshRedeem.getActionTicketRedeemRecheck()).not.toBe(failClosedRedeemRecheck);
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
