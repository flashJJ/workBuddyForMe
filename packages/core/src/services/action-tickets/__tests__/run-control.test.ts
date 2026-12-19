import { describe, expect, it } from 'vitest';
import { DesktopRunControlRegistry } from '../run-control';

describe('v7.10 Task 5：DesktopRunControlRegistry 运行控制代际', () => {
  it('beginRun 幂等且 stopRun/stopAll 递增 stopEpoch；checkTicket 精确匹配 runGeneration/stopEpoch/stopped', () => {
    const registry = new DesktopRunControlRegistry();
    const initial = registry.beginRun('run-1');
    expect(initial).toEqual({
      runId: 'run-1', runGeneration: 1, stopEpoch: 1, stopped: false,
    });
    expect(registry.beginRun('run-1')).toEqual(initial);
    expect(registry.checkTicket({ runId: 'run-1', runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: true });
    // v7.10 P2-4：未登记 runId fail-closed（task/chat/flow/subagent 均须入口 beginRun 登记）
    expect(registry.checkTicket({ runId: 'chat-run', runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: false, reasonCode: 'RUN_NOT_REGISTERED' });
    const chat = registry.beginRun('chat-run');
    expect(registry.checkTicket({
      runId: 'chat-run', runGeneration: chat.runGeneration, stopEpoch: chat.stopEpoch,
    })).toEqual({ ok: true });
    registry.releaseRun('chat-run', chat.runGeneration);

    const stopped = registry.stopRun('run-1');
    expect(stopped).toMatchObject({ stopped: true, stopEpoch: 2, runGeneration: 1 });
    expect(registry.checkTicket({ runId: 'run-1', runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    expect(registry.checkTicket({ runId: 'run-1', runGeneration: 1, stopEpoch: 2 }))
      .toEqual({ ok: false, reasonCode: 'RUN_CANCELLED' });
    expect(registry.checkTicket({ runId: 'run-1', runGeneration: 2, stopEpoch: 2 }))
      .toEqual({ ok: false, reasonCode: 'GENERATION_MISMATCH' });
    // 重复 stop 幂等（不重复递增）
    expect(registry.stopRun('run-1').stopEpoch).toBe(2);

    registry.beginRun('run-2');
    registry.beginRun('run-3');
    expect(registry.stopAll().sort()).toEqual(['run-2', 'run-3']);
    expect(registry.get('run-2')).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(registry.stopAll()).toEqual([]);
  });

  it('旧 finally/release 仅按自身 runGeneration 清理，不触碰新代际与新 stopEpoch', () => {
    const registry = new DesktopRunControlRegistry();
    registry.beginRun('run-1', { runGeneration: 1 });
    expect(registry.releaseRun('run-1', 1)).toBe(true);
    expect(registry.get('run-1')).toMatchObject({ stopped: true, stopEpoch: 2 });

    // 同一 runId 重新登记进入新代际；旧 release 不得影响新代际
    const next = registry.beginRun('run-1');
    expect(next).toMatchObject({ runGeneration: 2, stopEpoch: 3, stopped: false });
    expect(registry.releaseRun('run-1', 1)).toBe(false);
    expect(registry.get('run-1')).toMatchObject({
      runGeneration: 2, stopEpoch: 3, stopped: false,
    });
    expect(registry.checkTicket({ runId: 'run-1', runGeneration: 2, stopEpoch: 3 }))
      .toEqual({ ok: true });
  });

  it('stopRun 对未登记 run 写入停止墓碑；墓碑上限仅淘汰已停止记录且输入非法抛错', () => {
    const registry = new DesktopRunControlRegistry({ maxStates: 2 });
    const tombstone = registry.stopRun('run-early');
    expect(tombstone).toEqual({
      runId: 'run-early', runGeneration: 1, stopEpoch: 2, stopped: true,
    });
    expect(registry.checkTicket({ runId: 'run-early', runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });

    registry.beginRun('run-a');
    registry.beginRun('run-b');
    expect(registry.get('run-a')).not.toBeNull();
    expect(() => registry.beginRun('')).toThrow('runId');
    expect(() => registry.get('run-a')).not.toThrow();
    expect(() => registry.stopAll()).not.toThrow();
  });
});
