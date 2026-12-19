import { describe, expect, it } from 'vitest';
import { executeGatedDesktopAction } from '../gated-desktop-execution';
import type { DesktopActionGateMeta, DesktopActionRunScope } from '../types';
import { makeDesktopRuntime, makeGateMeta, makeTool, makeToolCtx, NOW } from './fixtures';

function baseScope(overrides: Partial<DesktopActionRunScope> = {}): DesktopActionRunScope {
  return { runId: 'run-1', runGeneration: 1, stopEpoch: 1, source: 'task_loop', ...overrides };
}

describe('v7.10 Task 4：受控桌面动作执行（AttemptGrant/ActionContext/GuardedToolExecutor）', () => {
  it('正例：门控放行 + 完整授权链 + dispatch → 签发 ticket 并交给 dispatch，绝不调用裸 tool.run', async () => {
    const fixture = makeDesktopRuntime();
    const tool = makeTool('mouse_click');
    const gate = makeGateMeta('mouse_click', { x: 5, y: 6 });
    const record = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool,
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate,
      scope: baseScope(),
      runtime: fixture.runtime,
      now: () => NOW,
    });

    expect(record).toMatchObject({
      outcome: 'succeeded',
      dispatched: true,
      route: '/input/mouse-click',
      grantState: 'succeeded',
      targetSummary: gate.targetSummary,
    });
    expect(record.result).toMatchObject({ ok: true, output: 'dispatch-ok' });
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(tool.run).not.toHaveBeenCalled();
    const dispatched = fixture.dispatch.mock.calls[0]![0] as {
      normalized: { argsHash: string; normalized: Record<string, unknown> };
      ticket: { state: string; route: string };
      context: { runId: string; callId: string; source: string; grantId: string };
    };
    expect(dispatched.normalized.normalized).toMatchObject({ x: 5, y: 6, button: 'left', double: false });
    expect(dispatched.normalized.argsHash).toBe(gate.actionRequest.action.argsHash);
    expect(dispatched.ticket).toMatchObject({ state: 'issued', route: '/input/mouse-click' });
    expect(dispatched.context).toMatchObject({
      runId: 'run-1',
      callId: 'call-1',
      source: 'task_loop',
      grantId: record.grantId,
    });
    expect('ticketId' in dispatched.context).toBe(false);
    expect(JSON.stringify(dispatched.context)).not.toContain('ticketId');
    expect(JSON.stringify(record)).not.toContain('ticket-test-');
    expect(fixture.attemptGrants.get(record.grantId)?.state).toBe('succeeded');
  });

  it('授权后改参数 / 伪造受信任字段 / runId 作用域不一致均拒绝，dispatch 与裸工具均为 0', async () => {
    const tampered = makeDesktopRuntime();
    const record = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 9, y: 9 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: tampered.runtime,
      now: () => NOW,
    });
    expect(record).toMatchObject({
      outcome: 'denied',
      dispatched: false,
      guardErrorCode: 'desktop_args_mismatch',
    });
    expect(tampered.dispatch).not.toHaveBeenCalled();

    const forged = makeDesktopRuntime();
    const forgedGate = makeGateMeta('mouse_click', { x: 5, y: 6 });
    const forgedRecord = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6, ticketId: 'forged', runId: 'evil-run' },
      toolCtx: makeToolCtx(),
      gate: forgedGate,
      scope: baseScope(),
      runtime: forged.runtime,
      now: () => NOW,
    });
    expect(forgedRecord).toMatchObject({ outcome: 'denied', dispatched: false });
    expect(forged.dispatch).not.toHaveBeenCalled();
    expect(forgedRecord.result.summary).toContain('已拒绝');

    const scopeMismatch = makeDesktopRuntime();
    const mismatch = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope({ runId: 'run-other' }),
      runtime: scopeMismatch.runtime,
      now: () => NOW,
    });
    expect(mismatch).toMatchObject({ outcome: 'denied', dispatched: false });
    expect(scopeMismatch.dispatch).not.toHaveBeenCalled();
  });

  it('缺 dispatch / 缺运行时：默认拒绝且清理未用 AttemptGrant，不调用底层 execute', async () => {
    const noDispatch = makeDesktopRuntime();
    delete (noDispatch.runtime as { dispatch?: unknown }).dispatch;
    const tool = makeTool('mouse_click');
    const record = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool,
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: noDispatch.runtime,
      now: () => NOW,
    });
    expect(record).toMatchObject({
      outcome: 'unavailable',
      dispatched: false,
      guardErrorCode: 'desktop_write_unavailable',
    });
    expect(record.grantState).toBe('cancelled');
    expect(noDispatch.dispatch).not.toHaveBeenCalled();
    expect(tool.run).not.toHaveBeenCalled();

    const noRuntimeTool = makeTool('mouse_click');
    const noRuntime = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: noRuntimeTool,
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: null,
      now: () => NOW,
    });
    expect(noRuntime).toMatchObject({
      outcome: 'unavailable',
      dispatched: false,
      guardErrorCode: 'action_context_required',
    });
    expect(noRuntimeTool.run).not.toHaveBeenCalled();
  });

  it('停止/stopEpoch 变化/目标复核失败均在提交前取消 grant 且不 dispatch', async () => {
    const stopped = await (async () => {
      const fixture = makeDesktopRuntime();
      const record = await executeGatedDesktopAction({
        entry: 'task_loop',
        tool: makeTool('mouse_click'),
        rawArgs: { x: 5, y: 6 },
        toolCtx: makeToolCtx(),
        gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
        scope: baseScope({ isStopped: () => true }),
        runtime: fixture.runtime,
        now: () => NOW,
      });
      return { record, fixture };
    })();
    expect(stopped.record).toMatchObject({
      outcome: 'denied',
      dispatched: false,
      guardErrorCode: 'desktop_run_stopped',
    });
    expect(stopped.record.grantState).toBe('cancelled');
    expect(stopped.fixture.dispatch).not.toHaveBeenCalled();

    const epochFixture = makeDesktopRuntime({
      getRunState: () => ({ stopped: false, stopEpoch: 99, runGeneration: 1 }),
    });
    const epoch = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: epochFixture.runtime,
      now: () => NOW,
    });
    expect(epoch).toMatchObject({
      outcome: 'denied',
      guardErrorCode: 'desktop_stop_epoch_changed',
      dispatched: false,
    });
    expect(epochFixture.dispatch).not.toHaveBeenCalled();

    const recheckFixture = makeDesktopRuntime({
      revalidateTarget: (async () => ({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' })) as never,
    });
    const rechecked = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: recheckFixture.runtime,
      now: () => NOW,
    });
    expect(rechecked).toMatchObject({
      outcome: 'denied',
      guardErrorCode: 'desktop_target_recheck_failed',
      dispatched: false,
    });
    expect(recheckFixture.dispatch).not.toHaveBeenCalled();
  });

  it('v7.10 P2-5：运行时缺少 getRunState 时不回退静态 stopEpoch，失败关闭且零 dispatch', async () => {
    const fixture = makeDesktopRuntime();
    delete (fixture.runtime as { getRunState?: unknown }).getRunState;
    const record = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
      scope: baseScope(),
      runtime: fixture.runtime,
      now: () => NOW,
    });
    expect(record).toMatchObject({
      outcome: 'denied',
      dispatched: false,
      guardErrorCode: 'desktop_run_state_unavailable',
    });
    expect(record.grantState).toBe('cancelled');
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(makeTool('mouse_click').run).not.toHaveBeenCalled();
  });

  it('浏览器工具在受信任 runId 范围内执行；伪造的 allowDomains/runId 字段不能进入参数', async () => {
    const fixture = makeDesktopRuntime();
    const gate: DesktopActionGateMeta = makeGateMeta(
      'browser_click',
      { selector: '#submit' },
      { origin: 'http://127.0.0.1:3000' },
    );
    const record = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('browser_click'),
      rawArgs: { selector: '#submit' },
      toolCtx: makeToolCtx(),
      gate,
      scope: baseScope({
        trustedContext: { runId: 'run-1' },
      }),
      runtime: fixture.runtime,
      now: () => NOW,
    });
    expect(record).toMatchObject({ outcome: 'succeeded', dispatched: true });
    const dispatched = fixture.dispatch.mock.calls[0]![0] as {
      normalized: { normalized: Record<string, unknown> };
    };
    expect(dispatched.normalized.normalized).toMatchObject({ selector: '#submit', runId: 'run-1' });
  });
});
