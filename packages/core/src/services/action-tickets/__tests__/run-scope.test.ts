import { describe, expect, it, vi } from 'vitest';
import { DesktopRunControlRegistry } from '../run-control';
import { beginRunControlScope } from '../run-scope';

describe('v7.10 Task 5：runControl 中止回调与 chat/flow/subagent 统一登记作用域', () => {
  it('registerAbort：stopRun/stopAll 同步触发中止回调；releaseRun 不触发；旧代际注销不误删新绑定', () => {
    const registry = new DesktopRunControlRegistry();
    const state = registry.beginRun('flow-1');
    const aborts: string[] = [];
    const unregister1 = registry.registerAbort('flow-1', state.runGeneration, (reason) =>
      aborts.push(`first:${reason}`),
    );
    registry.stopRun('flow-1');
    expect(aborts).toEqual(['first:run_stopped']);
    expect(registry.get('flow-1')).toMatchObject({ stopped: true, stopEpoch: 2 });

    // 新代际重新登记并绑定新回调；旧代际注销函数不得删除新绑定
    const next = registry.beginRun('flow-1');
    expect(next.runGeneration).toBe(2);
    const unregister2 = registry.registerAbort('flow-1', next.runGeneration, (reason) =>
      aborts.push(`second:${reason}`),
    );
    unregister1();
    registry.stopAll();
    expect(aborts).toEqual(['first:run_stopped', 'second:stop_all']);

    // 自然终态 release 只清理绑定，不触发中止回调
    const registry2 = new DesktopRunControlRegistry();
    const s2 = registry2.beginRun('chat-1');
    const onAbort = vi.fn();
    registry2.registerAbort('chat-1', s2.runGeneration, onAbort);
    expect(registry2.releaseRun('chat-1', s2.runGeneration)).toBe(true);
    expect(onAbort).not.toHaveBeenCalled();
    expect(registry2.checkTicket({
      runId: 'chat-1', runGeneration: s2.runGeneration, stopEpoch: s2.stopEpoch,
    })).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    unregister2();
  });

  it('beginRunControlScope：登记代际、合并 baseSignal、stop-all 触发 abort、finish 仅清理自身代际票据', () => {
    const registry = new DesktopRunControlRegistry();
    const cancelRunTickets = vi.fn();
    const scope = beginRunControlScope({
      runControl: registry,
      runId: 'chat-conv-1',
      cancelRunTickets,
    });
    expect(registry.get('chat-conv-1')).toMatchObject({
      runGeneration: 1, stopEpoch: 1, stopped: false,
    });
    expect(registry.checkTicket({
      runId: 'chat-conv-1', runGeneration: scope.runGeneration, stopEpoch: scope.stopEpoch,
    })).toEqual({ ok: true });

    // 全局急停：状态停止 + stopEpoch 变化 + scope.signal 中止
    expect(registry.stopAll()).toEqual(['chat-conv-1']);
    expect(scope.signal.aborted).toBe(true);
    expect(registry.checkTicket({
      runId: 'chat-conv-1', runGeneration: scope.runGeneration, stopEpoch: scope.stopEpoch,
    })).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });

    scope.finish();
    expect(cancelRunTickets).toHaveBeenCalledWith('chat-conv-1', 1);
    scope.finish();
    expect(cancelRunTickets).toHaveBeenCalledTimes(1);

    // baseSignal 断开也会推进 stopEpoch（客户端断开使在途票据失效）
    const base = new AbortController();
    const cancel2 = vi.fn();
    const flowScope = beginRunControlScope({
      runControl: registry,
      runId: 'flow-run-1',
      baseSignal: base.signal,
      cancelRunTickets: cancel2,
    });
    base.abort();
    expect(flowScope.signal.aborted).toBe(true);
    expect(registry.get('flow-run-1')).toMatchObject({ stopped: true, stopEpoch: 2 });
    flowScope.finish();
    expect(cancel2).toHaveBeenCalledWith('flow-run-1', 1);
  });

  it('v7.70：同会话并发聊天回合使用独立 runControlId，代际互不取消且票据清理仍按会话 id', () => {
    const registry = new DesktopRunControlRegistry();
    const cancel = vi.fn();
    const first = beginRunControlScope({
      runControl: registry,
      runId: 'conv-1',
      runControlId: 'chat:conv-1:r1',
      cancelRunTickets: cancel,
    });
    const second = beginRunControlScope({
      runControl: registry,
      runId: 'conv-1',
      runControlId: 'chat:conv-1:r2',
      cancelRunTickets: cancel,
    });
    expect(first.runId).toBe('conv-1');
    expect(first.signal.aborted).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(registry.get('chat:conv-1:r1')).not.toBeNull();
    expect(registry.get('chat:conv-1:r2')).not.toBeNull();

    second.finish();
    expect(registry.get('chat:conv-1:r2')).toMatchObject({ stopped: true });
    expect(registry.get('chat:conv-1:r1')).toMatchObject({ stopped: false });
    expect(first.signal.aborted).toBe(false);
    first.finish();
    expect(cancel).toHaveBeenCalledWith('conv-1', 1);
    expect(registry.get('chat:conv-1:r1')).toMatchObject({ stopped: true });
  });

  it('外部 AbortController + onStop：subagent 停止时标记取消并拒绝审批，取消后 finish 释放代际', () => {
    const registry = new DesktopRunControlRegistry();
    const controller = new AbortController();
    const onStop = vi.fn();
    const scope = beginRunControlScope({
      runControl: registry,
      runId: 'subagent-1',
      abortController: controller,
      onStop,
    });
    registry.stopRun('subagent-1', { runGeneration: scope.runGeneration });
    expect(controller.signal.aborted).toBe(true);
    expect(onStop).toHaveBeenCalledWith('run_stopped');
    expect(scope.signal.aborted).toBe(true);
    scope.finish();
    expect(registry.get('subagent-1')).toMatchObject({ stopped: true, stopEpoch: 2 });
  });
});
