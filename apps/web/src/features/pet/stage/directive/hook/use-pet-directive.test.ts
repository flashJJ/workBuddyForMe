// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeBridge, flush, setup } from '../directive-test-fixtures';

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
