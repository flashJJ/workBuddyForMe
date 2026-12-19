import { describe, expect, it, vi } from 'vitest';
import {
  normalizeDesktopAction,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import {
  AttemptGrantStore,
  TicketStore,
} from '../../../services/action-tickets/index';
import { createActionContext, type ActionContext } from '../action-context';
import {
  authorizeDesktopExecution,
  type DesktopExecutionAuthorization,
} from '../desktop-execution-authorizer';

const NOW = 1_700_000_000_000;
const POLICY_HASH = 'p'.repeat(64);

function normalizedMouseClick(args: unknown = { x: 1, y: 2 }): NormalizedDesktopAction {
  const result = normalizeDesktopAction('mouse_click', args);
  if (!result.ok) throw new Error(`normalize failed: ${result.message}`);
  return result;
}

function makeContext(norm: NormalizedDesktopAction, overrides: Record<string, unknown> = {}): ActionContext {
  return createActionContext({
    runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
    toolName: 'mouse_click', source: 'task_loop', server: 'builtin',
    args: norm.normalized, argsHash: norm.argsHash, targetId: 'target-1', observationGeneration: 2,
    providerIdentity: { kind: 'window', hwnd: '100' }, action: 'mouse_click', mode: 'confirm_each',
    risk: 'high', origin: 'desktop', pathRoots: [], policyVersion: 'v7.10-policy-1',
    policyHash: POLICY_HASH, issuedAt: NOW - 1_000, expiresAt: NOW + 1_000,
    runGeneration: 1, stopEpoch: 1, approval: { approvedBy: 'user', scope: 'call' }, ...overrides,
  });
}

function fixture(overrides: {
  grantFields?: Record<string, unknown>;
  contextOverrides?: Record<string, unknown>;
  grantId?: string;
  rawArgs?: unknown;
} = {}) {
  const norm = normalizedMouseClick();
  const grantStore = new AttemptGrantStore({ now: () => NOW });
  const ticketStore = new TicketStore({ now: () => NOW, generateTicketId: () => 'ticket-1-internal' });
  const grantId = overrides.grantId ?? 'grant-1';
  grantStore.prepare({
    grantId, runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1', toolName: 'mouse_click',
    route: norm.route, targetId: 'target-1', observationGeneration: 2, policyHash: POLICY_HASH,
    runGeneration: 1, stopEpoch: 1, argsHash: norm.argsHash, issuedAt: NOW - 1_000, expiresAt: NOW + 10_000,
    ...overrides.grantFields,
  });
  grantStore.approve(grantId);
  const context = makeContext(norm, {
    grantId,
    ...overrides.contextOverrides,
  });
  const revalidateTarget = vi.fn(
    (_input: { context: ActionContext; normalized: NormalizedDesktopAction; route: string; now: number }) =>
      ({ ok: true as const }),
  );
  const deps: DesktopExecutionAuthorization = {
    attemptGrants: grantStore,
    ticketStore,
    revalidateTarget,
    getRunState: () => ({ stopped: false, stopEpoch: 1, runGeneration: 1 }),
  };
  return { norm, grantStore, ticketStore, grantId, context, deps, revalidateTarget, rawArgs: overrides.rawArgs ?? { x: 1, y: 2 } };
}

describe('v7.10 Task 2：最终 authorizeExecution（AttemptGrant CAS → TicketStore 签发）', () => {
  it('授权链成功：同步 CAS 到 commit_started 并签发一次性 RouteTicket（不消费票）', async () => {
    const f = fixture();
    const result = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: f.rawArgs, context: f.context, deps: f.deps, now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attemptGrant).toMatchObject({ state: 'ticket_issued', grantId: 'grant-1' });
    expect(f.grantStore.get('grant-1')).toMatchObject({ state: 'ticket_issued' });
    expect(result.ticket).toMatchObject({
      grantId: 'grant-1', runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1',
      route: '/input/mouse-click', bodyHash: f.norm.argsHash, targetId: 'target-1',
      observationGeneration: 2, stopEpoch: 1, runGeneration: 1, state: 'issued',
    });
    expect(f.revalidateTarget).toHaveBeenCalledTimes(1);
    expect(f.revalidateTarget.mock.calls[0]?.[0]).toMatchObject({
      route: '/input/mouse-click', normalized: { argsHash: f.norm.argsHash },
    });
    expect('ticketId' in f.context).toBe(false);
    expect(JSON.stringify(f.context)).not.toContain(result.ticket.ticketId);
  });

  it('同一 ticket 并发 redeem 返回 409 ticket_in_use，已有结论重复返回 TICKET_ALREADY_REDEEMED', async () => {
    const f = fixture();
    const authorized = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: f.rawArgs, context: f.context, deps: f.deps, now: NOW,
    });
    if (!authorized.ok) throw new Error('authorize failed');
    const ticket = authorized.ticket;
    let release!: (value: { ok: true }) => void;
    const pendingRecheck = new Promise<{ ok: true }>((resolve) => { release = resolve; });
    const first = f.ticketStore.redeem(
      { ticketId: ticket.ticketId, route: ticket.route, bodyHash: ticket.bodyHash, now: NOW },
      { recheck: () => pendingRecheck },
    );
    await Promise.resolve();
    const concurrent = await f.ticketStore.redeem({
      ticketId: ticket.ticketId, route: ticket.route, bodyHash: ticket.bodyHash, now: NOW,
    });
    expect(concurrent).toMatchObject({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_IN_USE' });
    release({ ok: true });
    expect(await first).toMatchObject({ status: 200, decision: 'allow', leaseUntil: NOW + 1_000 });
    const replay = await f.ticketStore.redeem({
      ticketId: ticket.ticketId, route: ticket.route, bodyHash: ticket.bodyHash, now: NOW,
    });
    expect(replay).toMatchObject({
      status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_REDEEMED',
    });
  });

  it('授权后替换 args/伪造受信任字段/篡改 context.args 均被拒绝且不提交', async () => {
    const changed = fixture({ rawArgs: { x: 9, y: 9 } });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: changed.rawArgs, context: changed.context, deps: changed.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_args_mismatch', reasonCode: 'ARGS_HASH_MISMATCH' });
    expect(changed.grantStore.get('grant-1')?.state).toBe('approved');

    const forged = fixture({ rawArgs: { x: 1, y: 2, ticketId: 'forged' } });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: forged.rawArgs, context: forged.context, deps: forged.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_args_mismatch' });
    expect(forged.grantStore.get('grant-1')?.state).toBe('approved');

    const norm = normalizedMouseClick();
    const tamperedArgs = createActionContext({
      ...makeContext(norm),
      args: { ...norm.normalized, x: 9 },
    });
    const tampered = fixture();
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: tampered.rawArgs, context: tamperedArgs, deps: tampered.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_args_mismatch', reasonCode: 'CONTEXT_ARGS_MISMATCH' });
    const wrongHash = fixture({ contextOverrides: { argsHash: 'f'.repeat(64) } });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: wrongHash.rawArgs, context: wrongHash.context, deps: wrongHash.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_args_mismatch', reasonCode: 'ARGS_HASH_MISMATCH' });
  });

  it('AttemptGrant 绑定不一致/已消费/重放被拒绝：不签发第二张票', async () => {
    const mismatch = fixture({ grantFields: { callId: 'call-2' } });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: mismatch.rawArgs, context: mismatch.context, deps: mismatch.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_attempt_grant_denied', reasonCode: 'CALL_MISMATCH' });
    expect(mismatch.grantStore.get('grant-1')?.state).toBe('cancelled');

    const replay = fixture();
    const first = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: replay.rawArgs, context: replay.context, deps: replay.deps, now: NOW,
    });
    expect(first.ok).toBe(true);
    const issueSpy = vi.spyOn(replay.ticketStore, 'issue');
    const second = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: replay.rawArgs, context: replay.context, deps: replay.deps, now: NOW,
    });
    expect(second).toMatchObject({ ok: false, errorCode: 'desktop_attempt_grant_denied' });
    expect(issueSpy).not.toHaveBeenCalled();

    const dupAttempt = fixture();
    dupAttempt.grantStore.prepare({
      grantId: 'grant-2', runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1', toolName: 'mouse_click',
      route: dupAttempt.norm.route, targetId: 'target-1', observationGeneration: 2,
      policyHash: POLICY_HASH, runGeneration: 1, stopEpoch: 1, argsHash: dupAttempt.norm.argsHash,
      issuedAt: NOW - 1_000, expiresAt: NOW + 10_000,
    });
    dupAttempt.grantStore.approve('grant-2');
    expect((await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: dupAttempt.rawArgs, context: dupAttempt.context, deps: dupAttempt.deps, now: NOW,
    })).ok).toBe(true);
    const secondAttempt = createActionContext({ ...makeContext(dupAttempt.norm), grantId: 'grant-2' });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: dupAttempt.rawArgs, context: secondAttempt, deps: dupAttempt.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_attempt_grant_denied', reasonCode: 'attempt_already_consumed' });
  });

  it('stopEpoch 改变/停止/信号 abort/目标失效/缺失端口均在 commit 前拒绝并取消 grant', async () => {
    const epoch = fixture();
    epoch.deps.getRunState = () => ({ stopped: false, stopEpoch: 2, runGeneration: 1 });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: epoch.rawArgs, context: epoch.context, deps: epoch.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_stop_epoch_changed', reasonCode: 'STOP_EPOCH_CHANGED' });
    expect(epoch.grantStore.get('grant-1')?.state).toBe('cancelled');

    const stopped = fixture();
    stopped.deps.getRunState = () => ({ stopped: true, stopEpoch: 1 });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: stopped.rawArgs, context: stopped.context, deps: stopped.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_run_stopped' });

    const aborted = fixture();
    const controller = new AbortController();
    controller.abort();
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: aborted.rawArgs, context: aborted.context, deps: aborted.deps, now: NOW,
      signal: controller.signal,
    })).toMatchObject({ ok: false, errorCode: 'desktop_run_stopped' });

    const stale = fixture();
    stale.deps.revalidateTarget = () => ({ ok: false, reasonCode: 'TARGET_STALE' });
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: stale.rawArgs, context: stale.context, deps: stale.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_target_recheck_failed', reasonCode: 'TARGET_STALE' });
    expect(stale.grantStore.get('grant-1')?.state).toBe('cancelled');

    const missingRun = fixture();
    delete missingRun.deps.getRunState;
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: missingRun.rawArgs, context: missingRun.context, deps: missingRun.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_run_state_unavailable' });
    const missingRecheck = fixture();
    delete missingRecheck.deps.revalidateTarget;
    expect(await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: missingRecheck.rawArgs, context: missingRecheck.context, deps: missingRecheck.deps, now: NOW,
    })).toMatchObject({ ok: false, errorCode: 'desktop_target_recheck_failed' });
  });

  it('目标复核等待期间发生停止：复核后再次检查，阻止 commit 与签票', async () => {
    const f = fixture();
    const state = { stopped: false, stopEpoch: 1, runGeneration: 1 };
    f.deps.getRunState = () => ({ ...state });
    let release!: (value: { ok: true }) => void;
    f.deps.revalidateTarget = () => new Promise<{ ok: true }>((resolve) => { release = resolve; });
    const issueSpy = vi.spyOn(f.ticketStore, 'issue');
    const pending = authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: f.rawArgs, context: f.context, deps: f.deps, now: NOW,
    });
    await Promise.resolve();
    state.stopped = true;
    release({ ok: true });
    expect(await pending).toMatchObject({ ok: false, errorCode: 'desktop_run_stopped' });
    expect(f.grantStore.get('grant-1')?.state).toBe('cancelled');
    expect(issueSpy).not.toHaveBeenCalled();
  });

  it('签发异常归 failed 并拒绝（ticket_issue_failed）', async () => {
    const f = fixture();
    const failingStore = {
      issue: () => { throw new Error('issuer down'); },
      get: () => undefined,
    };
    const result = await authorizeDesktopExecution({
      toolName: 'mouse_click', rawArgs: f.rawArgs, context: f.context, now: NOW,
      deps: { ...f.deps, ticketStore: failingStore },
    });
    expect(result).toMatchObject({ ok: false, errorCode: 'desktop_ticket_issue_failed' });
    expect(f.grantStore.get('grant-1')?.state).toBe('failed');
  });
});
