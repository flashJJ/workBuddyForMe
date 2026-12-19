import { describe, expect, it, vi } from 'vitest';
import {
  buildActionIndicatorPrompt,
  createPetTaskActionIndicator,
  indicateBeforeDesktopAction,
  waitForActionIndicatorWindow,
} from '../action-indicator';
import { makeGateMeta } from './fixtures';

describe('v7.10 Task 4：动作前 pet directive 提示与可取消窗口', () => {
  it('文案只含工具/目标/动作摘要且不超过 pet say 上限，不带原始参数', () => {
    const prompt = buildActionIndicatorPrompt({
      toolName: 'mouse_click',
      targetSummary: '窗口：临时文件.txt',
      actionSummary: '鼠标左键单击 (10, 20)',
    });
    expect(prompt).toContain('mouse_click');
    expect(prompt).toContain('临时文件.txt');
    expect(prompt.length).toBeLessThanOrEqual(120);
    const long = buildActionIndicatorPrompt({
      toolName: 'x'.repeat(200),
      targetSummary: 't'.repeat(200),
      actionSummary: 'a'.repeat(200),
    });
    expect(long.length).toBe(120);
    expect(long.endsWith('…')).toBe(true);
  });

  it('复用 pet directive: 发送非朗读 say 指令；通道失败不抛出也不重试', async () => {
    const perform = vi.fn(async (_command: { kind: string; text: string; tts?: boolean }) => ({
      status: 'completed',
    }));
    const indicator = createPetTaskActionIndicator({
      pet: { capabilities: async () => ({} as never), perform } as never,
    });
    await indicator.show({
      runId: 'run-1',
      callId: 'call-1',
      toolName: 'mouse_click',
      targetSummary: '窗口：临时文件.txt',
      actionSummary: '点击',
      actionRequest: makeGateMeta().actionRequest,
    });
    expect(perform).toHaveBeenCalledTimes(1);
    const command = perform.mock.calls[0]![0] as { kind: string; text: string; tts: boolean };
    expect(command).toMatchObject({ kind: 'say', tts: false });
    expect(command.text).toContain('临时文件.txt');

    const failing = createPetTaskActionIndicator({
      pet: {
        capabilities: async () => ({} as never),
        perform: vi.fn(async () => { throw new Error('channel offline'); }),
      } as never,
    });
    await expect(
      failing.show({
        runId: 'run-1',
        callId: 'call-1',
        toolName: 'mouse_click',
        targetSummary: 'x',
        actionSummary: 'y',
        actionRequest: makeGateMeta().actionRequest,
      }),
    ).resolves.toBeUndefined();
  });

  it('窗口内收到停止信号立即取消并调用 indicator.cancel；不等待完整窗口', async () => {
    const controller = new AbortController();
    const show = vi.fn();
    const cancel = vi.fn();
    const pending = indicateBeforeDesktopAction({
      indicator: { show, cancel },
      meta: makeGateMeta(),
      runId: 'run-1',
      callId: 'call-1',
      windowMs: 5_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 5);
    const outcome = await pending;
    expect(outcome).toMatchObject({ shown: true, cancelled: true, reason: 'STOP_SIGNAL' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0]![0]).toMatchObject({
      runId: 'run-1',
      callId: 'call-1',
      toolName: 'mouse_click',
    });
  });

  it('isStopped 在窗口到期时为真同样取消；零窗口且未停止则放行', async () => {
    let stopped = false;
    const pending = waitForActionIndicatorWindow({
      windowMs: 15,
      isStopped: () => stopped,
    });
    stopped = true;
    await expect(pending).resolves.toMatchObject({ cancelled: true, reason: 'STOPPED' });

    await expect(
      waitForActionIndicatorWindow({ windowMs: 0, isStopped: () => false }),
    ).resolves.toMatchObject({ shown: true, cancelled: false, windowMs: 0 });
    await expect(
      waitForActionIndicatorWindow({ windowMs: 100, isStopped: () => true }),
    ).resolves.toMatchObject({ cancelled: true, reason: 'STOP_SIGNAL' });
  });

  it('无指示器时如实返回 shown=false，不伪造提示', async () => {
    const outcome = await indicateBeforeDesktopAction({
      meta: makeGateMeta(),
      runId: 'run-1',
      callId: 'call-1',
      windowMs: 100,
    });
    expect(outcome).toMatchObject({ shown: false, cancelled: false, reason: 'NO_INDICATOR' });
  });
});
