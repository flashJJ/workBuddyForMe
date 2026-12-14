import { describe, expect, it, vi } from 'vitest';
import { executeSeatDirective, type SeatDirectiveController } from './seat-directive';

function setup(initialPhase = 'idle') {
  const state = { phase: initialPhase, failure: null as string | null, weight: 0, revision: 0 };
  const standUp = vi.fn(() => {
    state.revision += 1;
    state.phase = 'idle';
    state.weight = 0;
  });
  const standUpIfRevision = vi.fn((revision: number) => {
    if (revision !== state.revision) return false;
    standUp();
    return true;
  });
  const sitAtProp = vi.fn<(id: string) => { ok: boolean; reasons: string[] }>(() => {
    state.revision += 1;
    state.phase = 'approach';
    return { ok: true, reasons: [] };
  });
  const controller: SeatDirectiveController = {
    sitAtProp,
    standUp,
    standUpIfRevision,
    seatDebug: {
      get weight() { return state.weight; },
      get sequence() {
        return { phase: state.phase, failure: state.failure, revision: state.revision };
      },
    },
  };
  return { state, standUp, standUpIfRevision, sitAtProp, controller };
}

describe('executeSeatDirective', () => {
  it('sit 受理后等待 seated，而不是立即回报完成', async () => {
    const { state, controller, sitAtProp } = setup();
    const pending = executeSeatDirective({ action: 'sit', prop: 'chair' }, controller);
    await Promise.resolve();
    expect(sitAtProp).toHaveBeenCalledWith('chair');
    state.phase = 'seated';
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it('stand 等待权重归零并只调用一次 standUp', async () => {
    const { state, controller, standUp } = setup('standing');
    state.weight = 0.4;
    const pending = executeSeatDirective({ action: 'stand', prop: 'chair' }, controller);
    await Promise.resolve();
    state.weight = 0;
    await expect(pending).resolves.toEqual({ ok: true });
    expect(standUp).toHaveBeenCalledTimes(1);
  });

  it('未挂载/非座椅/busy 映射为可读拒绝', async () => {
    const { controller, sitAtProp } = setup();
    sitAtProp.mockReturnValueOnce({ ok: false, reasons: ['prop-not-mounted'] });
    await expect(executeSeatDirective({ action: 'sit', prop: 'chair' }, controller))
      .resolves.toMatchObject({ ok: false, reason: 'unknown_capability' });
    sitAtProp.mockReturnValueOnce({ ok: false, reasons: ['seat-sequence-busy'] });
    await expect(executeSeatDirective({ action: 'sit', prop: 'chair' }, controller))
      .resolves.toMatchObject({ ok: false, reason: 'busy' });
  });

  it('外部触摸/拖拽接管返回 aborted cancelled', async () => {
    const { state, controller } = setup('approach');
    const pending = executeSeatDirective({ action: 'sit', prop: 'chair' }, controller);
    state.phase = 'idle';
    state.failure = 'user-drag';
    await expect(pending).resolves.toEqual({
      ok: false, reason: 'cancelled', detail: '入座被接管：user-drag', status: 'aborted',
    });
  });

  it('同一时间轴主动 stand 结束未完成的 sit 时按正常收尾', async () => {
    const { state, controller } = setup('approach');
    const pending = executeSeatDirective({ action: 'sit', prop: 'chair' }, controller);
    state.phase = 'idle';
    state.failure = 'stand-up';
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it('请求取消时发起起身并返回 aborted', async () => {
    const { controller, standUp } = setup('sitting');
    let cancelled = false;
    const pending = executeSeatDirective({ action: 'sit', prop: 'chair' }, controller, () => cancelled);
    cancelled = true;
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'cancelled', status: 'aborted' });
    expect(standUp).toHaveBeenCalled();
  });

  it('旧 sit 取消时若新 sit 已开始，不得对新序列调用 standUp', async () => {
    const { state, controller, standUp } = setup('approach');
    let oldCancelled = false;
    const oldSit = executeSeatDirective(
      { action: 'sit', prop: 'chair' }, controller, () => oldCancelled,
    );
    const newSit = executeSeatDirective({ action: 'sit', prop: 'chair' }, controller);
    expect(state.revision).toBe(2);

    oldCancelled = true;
    await expect(oldSit).resolves.toMatchObject({ status: 'aborted', reason: 'cancelled' });
    expect(standUp).not.toHaveBeenCalled();
    expect(state.phase).toBe('approach');

    state.phase = 'seated';
    await expect(newSit).resolves.toEqual({ ok: true });
  });

  it('Live2D/空控制器明确不支持', async () => {
    await expect(executeSeatDirective({ action: 'sit', prop: 'chair' }, null))
      .resolves.toMatchObject({ ok: false, reason: 'unsupported_avatar' });
    await expect(executeSeatDirective({ action: 'stand', prop: 'chair' }, {}))
      .resolves.toMatchObject({ ok: false, reason: 'unsupported_avatar' });
  });
});
