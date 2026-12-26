import { describe, expect, it, vi } from 'vitest';
import { DesktopRunControlRegistry } from '@wbfm/core/services';
import { createStopAllRuns } from '../desktop-action/stop-all-runs';

describe('v7.10 Task 5：stop-all 统一停止 task/chat/flow/subagent', () => {
  it('推进全部已登记 run 的 stopEpoch、触发中止回调、按代际取消票据并停止角色/流程/外部代理', () => {
    const desktopRunControl = new DesktopRunControlRegistry();
    const chat = desktopRunControl.beginRun('chat-1');
    const flow = desktopRunControl.beginRun('flow-1');
    const subagent = desktopRunControl.beginRun('subagent-1');
    const aborts: string[] = [];
    desktopRunControl.registerAbort('chat-1', chat.runGeneration, (reason) => aborts.push(`chat:${reason}`));
    desktopRunControl.registerAbort('flow-1', flow.runGeneration, (reason) => aborts.push(`flow:${reason}`));
    desktopRunControl.registerAbort('subagent-1', subagent.runGeneration, (reason) =>
      aborts.push(`subagent:${reason}`),
    );
    const cancelRunTickets = vi.fn();
    const stopPerformance = vi.fn();
    const taskStopAll = vi.fn(() => 2);
    const flowCancel = vi.fn(() => true);
    const subagentCancelAll = vi.fn(() => 1);
    const stopAll = createStopAllRuns({
      desktopRunControl,
      cancelRunTickets,
      stopPerformance,
      taskRunner: { stopAll: taskStopAll },
      flowRunner: { activeRunIds: () => ['flow-1'], cancel: flowCancel },
      subagentRuns: { cancelAll: subagentCancelAll },
    });

    const stopSources: string[] = [];
    desktopRunControl.registerStopListener((event) => stopSources.push(event.source));
    expect(stopAll()).toBe(3);
    expect(stopPerformance).toHaveBeenCalledTimes(1);
    expect(stopPerformance).toHaveBeenCalledWith('emergency-stop', 'stop_all');
    expect(stopSources.every((source) => source === 'emergency-stop')).toBe(true);
    expect(aborts.sort()).toEqual(['chat:stop_all', 'flow:stop_all', 'subagent:stop_all']);
    expect(cancelRunTickets).toHaveBeenCalledWith('chat-1', chat.runGeneration);
    expect(cancelRunTickets).toHaveBeenCalledWith('flow-1', flow.runGeneration);
    expect(cancelRunTickets).toHaveBeenCalledWith('subagent-1', subagent.runGeneration);
    expect(taskStopAll).toHaveBeenCalledTimes(1);
    expect(flowCancel).toHaveBeenCalledWith('flow-1');
    expect(subagentCancelAll).toHaveBeenCalledTimes(1);
    // v7.39：外部代理按 runControl 已登记的 stoppedIds 过滤取消（只清自己登记的）
    expect(subagentCancelAll).toHaveBeenCalledWith(['chat-1', 'flow-1', 'subagent-1']);
    for (const id of ['chat-1', 'flow-1', 'subagent-1']) {
      expect(desktopRunControl.checkTicket({
        runId: id, runGeneration: 1, stopEpoch: 1,
      })).toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    }
    // 幂等：无活跃运行再次急停不重复推进/报错
    expect(createStopAllRuns({
      desktopRunControl,
      taskRunner: { stopAll: () => 0 },
      flowRunner: { activeRunIds: () => [], cancel: () => false },
      subagentRuns: { cancelAll: () => 0 },
    })()).toBe(0);

    // 关窗/stage-mutex 来源透传到 runControl 停止监听与演出停止钩子，非法来源回落急停
    const rc = new DesktopRunControlRegistry();
    rc.beginRun('run-x');
    const seen: string[] = [];
    const perf = vi.fn();
    const stopBySource = createStopAllRuns({
      desktopRunControl: rc,
      stopPerformance: perf,
      taskRunner: { stopAll: () => 0 },
      flowRunner: { activeRunIds: () => [], cancel: () => false },
      subagentRuns: { cancelAll: () => 0 },
    });
    rc.registerStopListener((event) => seen.push(event.source));
    stopBySource('stage-mutex');
    expect(seen).toEqual(['stage-mutex']);
    expect(perf).toHaveBeenCalledWith('stage-mutex', 'stop_all');
    rc.beginRun('run-x');
    stopBySource('bogus' as never);
    expect(seen).toEqual(['stage-mutex', 'emergency-stop']);
    expect(perf).toHaveBeenLastCalledWith('emergency-stop', 'stop_all');
  });
});
