// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';


import { fakeBridge, flush, setup } from '../directive-test-fixtures';
import type { PetDirectiveDebugApi } from '../runtime/debug';

describe('v6.3 M1：桌宠指令 hook', () => {
  it('合法 say 执行并回 completed', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { showLine } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'r1', command: { kind: 'say', text: '通道打通了' } });
      await flush();
    });
    expect(showLine).toHaveBeenCalledWith('通道打通了', 1_000);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'r1', status: 'completed', ok: true }),
    );
  });

  it('未知动作回 unknown_capability，且不透传执行', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { controllerRef } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'r2', command: { kind: 'motion', id: 'motion.none' } });
      await flush();
    });
    expect(controllerRef.current.playScriptMotion).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'r2',
        status: 'rejected',
        reason: 'unknown_capability',
      }),
    );
  });

  it('安静 / 睡眠 / 勿扰直接拒绝', async () => {
    const cases = [
      { flag: 'quiet', reason: 'quiet', initial: { quiet: true } },
      { flag: 'sleeping', reason: 'sleeping', initial: { sleeping: true } },
      { flag: 'dnd', reason: 'dnd', initial: { dnd: true } },
    ] as const;
    for (const item of cases) {
      const { bridge, report, emit } = fakeBridge();
      setup(bridge, item.initial);
      await act(async () => {
        emit({ requestId: `r-${item.flag}`, command: { kind: 'say', text: '在吗' } });
        await flush();
      });
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'rejected', reason: item.reason }),
      );
    }
  });

  it('非法指令回 unknown_capability（格式错误）', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({ requestId: 'r4', command: { kind: 'dance' } });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'r4',
        status: 'rejected',
        reason: 'unknown_capability',
        detail: '指令格式非法',
      }),
    );
  });

  it('执行前唤醒背对状态；门控拒绝不唤醒', async () => {
    const { bridge, emit } = fakeBridge();
    const { wake } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'wake-ok', command: { kind: 'say', text: '我转过来啦' } });
      await flush();
    });
    expect(wake).toHaveBeenCalledTimes(1);

    const quiet = fakeBridge();
    const second = setup(quiet.bridge, { quiet: true });
    await act(async () => {
      quiet.emit({ requestId: 'wake-quiet', command: { kind: 'say', text: '在吗' } });
      await flush();
    });
    expect(second.wake).not.toHaveBeenCalled();
  });
});

describe('v6.3 M2：sequence 编排与舞台指令', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sequence 按时间轴执行，结束时回 completed', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { controllerRef, showLine } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'seq-ok',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 0, directive: { kind: 'say', text: '开演' } },
            { atMs: 500, directive: { kind: 'expression', tag: 'joy' } },
          ],
          totalMs: 1_500,
        },
      });
      await flush();
    });
    expect(showLine).toHaveBeenCalled();
    expect(controllerRef.current.flashExpression).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(controllerRef.current.flashExpression).toHaveBeenCalledWith('joy', 1_200, 2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'seq-ok', status: 'completed', ok: true }),
    );
  });

  it('入座等待中收到停止：回 aborted 并调用 standUp', async () => {
    const { bridge, report, emit, emitCancel } = fakeBridge();
    const { controllerRef } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'sit-cancel', command: { kind: 'prop', prop: 'chair', action: 'sit' } });
      await flush();
    });
    expect(controllerRef.current.sitAtProp).toHaveBeenCalledWith('chair');
    await act(async () => {
      emitCancel();
      // 座椅等待按 80ms 轮询；让下一轮看到取消标记
      await new Promise((resolve) => setTimeout(resolve, 100));
      await flush();
    });
    expect(controllerRef.current.standUp).toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'sit-cancel', status: 'aborted', reason: 'cancelled' }),
    );
  });

  it('sequence 运行中进入安静模式：aborted', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { rerender, options } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'seq-abort',
        command: {
          kind: 'sequence',
          items: [{ atMs: 0, directive: { kind: 'say', text: '慢慢演' } }],
          totalMs: 5_000,
        },
      });
      await flush();
    });
    expect(report).not.toHaveBeenCalled();

    options.quiet = true;
    await act(async () => {
      rerender();
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'aborted', reason: 'quiet' }),
    );
  });

  it('序列超预算回 budget_exceeded', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({
        requestId: 'seq-budget',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 120_000, directive: { kind: 'say', text: '好', durationMs: 30_000 } },
          ],
        },
      });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'rejected', reason: 'budget_exceeded' }),
    );
  });

  it('sequence 内的未知槽位预检：整段拒绝，不演一半', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { showLine } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'seq-slot',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 0, directive: { kind: 'say', text: '先说话' } },
            { atMs: 100, directive: { kind: 'move', to: { slot: 'nowhere' } } },
          ],
        },
      });
      await flush();
    });
    expect(showLine).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'rejected',
        reason: 'unknown_capability',
        detail: '未知槽位 nowhere',
      }),
    );
  });

  it('不同通道可并行；同通道第二条 busy；定向取消只停止目标', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit, emitCancel } = fakeBridge();
    const { setCameraPreset } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'seq-long',
        intentId: 'intent-long',
        activityId: 'act-long',
        command: {
          kind: 'sequence',
          items: [{ atMs: 0, directive: { kind: 'say', text: '继续' } }],
          totalMs: 5_000,
        },
      });
      await flush();
    });
    await act(async () => {
      emit({ requestId: 'cam-parallel', command: { kind: 'camera', preset: 'close' } });
      await flush();
    });
    expect(setCameraPreset).toHaveBeenCalledWith('close');
    const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
    const beforeBusy = debugWindow.__petDirectiveDebug?.snapshot();
    expect(beforeBusy?.activities[0]).toMatchObject({
      intentId: 'intent-long', activityId: 'act-long',
      intents: [{ intentId: 'intent-long:step:0', channels: ['subtitle'] }],
    });
    expect(beforeBusy?.session.claims.find((claim) => claim.key === 'subtitle')?.payload)
      .toMatchObject({ intentIds: ['intent-long:step:0'] });

    await act(async () => {
      emit({ requestId: 'say-busy', command: { kind: 'say', text: '稍等' } });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'say-busy', reason: 'busy',
    }));

    await act(async () => {
      emitCancel('seq-long');
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'seq-long', intentId: 'intent-long', activityId: 'act-long',
      status: 'aborted', reason: 'cancelled',
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(report).toHaveBeenCalledTimes(3); // cam + busy + cancelled；无第二次完成
    vi.useRealTimers();
  });

  it('camera / lighting 下发到舞台桥', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { setCameraPreset, setLightingPreset } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'cam', command: { kind: 'camera', preset: 'close' } });
      await flush();
    });
    expect(setCameraPreset).toHaveBeenCalledWith('close');
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'cam', status: 'completed' }),
    );

    await act(async () => {
      emit({ requestId: 'light', command: { kind: 'lighting', preset: 'warm' } });
      await flush();
    });
    expect(setLightingPreset).toHaveBeenCalledWith('warm');
  });
});
