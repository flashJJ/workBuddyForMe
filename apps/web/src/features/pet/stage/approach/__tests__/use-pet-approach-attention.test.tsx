// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ApproachController,
  type ApproachDecision,
} from '@wbfm/shared/schemas';
import { usePetApproachAttention, type UsePetApproachAttentionOptions } from '../use-pet-approach-attention';
import { makeRequest, makeTarget, matchingPosition, rect } from './approach-fixtures';

type HookOptions = Partial<UsePetApproachAttentionOptions>;

function setup(clock: { now: number }, initial: HookOptions = {}) {
  return renderHook(
    (props: HookOptions) => usePetApproachAttention({
      modelId: 'haru',
      now: () => clock.now,
      ...props,
    }),
    { initialProps: initial },
  );
}

describe('v7.9 usePetApproachAttention 命令式生命周期', () => {
  it('begin 生成 attentionTarget；目标更新提升代际并使旧 movement 回调失效', () => {
    const clock = { now: 1200 };
    const { result } = setup(clock);
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.phase).toBe('idle');
    expect(result.current.origin).toBe('user-request');

    let started: ApproachDecision = null!;
    act(() => { started = result.current.begin(makeRequest()); });
    expect(started).toMatchObject({ outcome: 'approach', accepted: true, epoch: 1 });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.generation).toBe(1);
    expect(result.current.attentionTarget).toMatchObject({
      kind: 'screen-rect', generation: 1, rect: { x: 600, y: 300, width: 120, height: 80 },
    });

    let updated: ApproachDecision = null!;
    act(() => {
      updated = result.current.onTarget(makeTarget({
        observationGeneration: 5,
        targetRect: { ...rect, x: 500 },
      }), 1400);
    });
    expect(updated).toMatchObject({ accepted: true, epoch: 2, outcome: 'approach' });
    expect(result.current.generation).toBe(2);
    expect(result.current.attentionTarget).toMatchObject({ generation: 2, rect: { x: 500 } });

    let stale: ApproachDecision = null!;
    act(() => {
      stale = result.current.onArrival({ movementId: started.movementId!, windowGeneration: 3 }, 1450);
    });
    expect(stale).toMatchObject({ outcome: 'rejected', reason: 'stale-movement' });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).toMatchObject({ generation: 2, rect: { x: 500 } });
  });

  it('到达位置匹配才进入指示；位置不匹配降级 look_in_place 且清 indication', () => {
    const clock = { now: 1200 };
    const matched = setup(clock);
    let started = matched.result.current.begin(makeRequest());
    const position = matchingPosition(started);
    act(() => {
      matched.result.current.onArrival({
        movementId: started.movementId!,
        windowGeneration: 3,
        targetId: 'target-1',
        observationGeneration: 4,
        position,
      }, 1300);
    });
    expect(matched.result.current.phase).toBe('arrived');
    expect(matched.result.current.attentionTarget).not.toBeNull();
    let indicated: ApproachDecision = null!;
    act(() => { indicated = matched.result.current.confirmArrival(position, { now: 1300 }); });
    expect(indicated).toMatchObject({ outcome: 'indicate', phase: 'indicating' });
    expect(matched.result.current.attentionTarget).not.toBeNull();
    act(() => {
      indicated = matched.result.current.onPosition({ ...position, x: position.x + 160 }, { now: 1350 });
    });
    expect(indicated).toMatchObject({ outcome: 'look', reason: 'position-mismatch' });
    expect(matched.result.current.phase).toBe('looking');
    expect(matched.result.current.snapshot.indication).toBeNull();
    expect(matched.result.current.attentionTarget).toMatchObject({ kind: 'screen-rect' });

    const off = setup(clock);
    started = off.result.current.begin(makeRequest());
    const offPosition = { ...matchingPosition(started), x: matchingPosition(started).x + 200 };
    let degraded: ApproachDecision = null!;
    act(() => {
      degraded = off.result.current.onArrival({
        movementId: started.movementId!,
        windowGeneration: 3,
        position: offPosition,
      }, 1300);
    });
    expect(degraded).toMatchObject({ outcome: 'look', phase: 'looking', reason: 'position-mismatch' });
    expect(off.result.current.snapshot.indication).toBeNull();
    expect(off.result.current.confirmArrival(matchingPosition(started), { now: 1300 }))
      .toMatchObject({ outcome: 'rejected', reason: 'arrival-not-signaled' });
  });

  it('cancel/暂停/用户接管/窗口关闭清理状态与 attentionTarget，旧回调不再生效', () => {
    const clock = { now: 1200 };
    const cases: Array<[string, (api: ReturnType<typeof usePetApproachAttention>) => ApproachDecision]> = [
      ['cancelled', (api) => api.cancel('cancelled')],
      ['locked', (api) => api.pause('locked')],
      ['meeting', (api) => api.pause('meeting')],
      ['privacy', (api) => api.pause('privacy')],
      ['user-takeover', (api) => api.onUserTakeover()],
      ['window-closed', (api) => api.onWindowClosed(3)],
    ];
    for (const [reason, stop] of cases) {
      const hook = setup(clock);
      let started: ApproachDecision = null!;
      act(() => { started = hook.result.current.begin(makeRequest()); });
      expect(hook.result.current.attentionTarget).not.toBeNull();
      let stopped: ApproachDecision = null!;
      act(() => { stopped = stop(hook.result.current); });
      expect(stopped).toMatchObject({ outcome: 'stopped', accepted: true, phase: 'stopped', reason });
      expect(hook.result.current.phase).toBe('stopped');
      expect(hook.result.current.attentionTarget).toBeNull();
      expect(hook.result.current.snapshot).toMatchObject({
        sessionId: null, target: null, indication: null, intents: [],
      });
      let late: ApproachDecision = null!;
      act(() => {
        late = hook.result.current.onArrival({ movementId: started.movementId!, windowGeneration: 3 }, 1300);
      });
      expect(late).toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
      expect(hook.result.current.attentionTarget).toBeNull();
      hook.unmount();
    }

    const wrongWindow = setup(clock);
    act(() => {
      wrongWindow.result.current.begin(makeRequest());
      expect(wrongWindow.result.current.onWindowClosed(2))
        .toMatchObject({ outcome: 'rejected', reason: 'stale-window-generation' });
    });
    expect(wrongWindow.result.current.attentionTarget).not.toBeNull();
  });

  it('modelId 切换清空状态与 attentionTarget，新会话代际继续递增且旧回调被拒绝；卸载取消会话', () => {
    const clock = { now: 1200 };
    const { result, rerender, unmount } = setup(clock);
    let first: ApproachDecision = null!;
    act(() => { first = result.current.begin(makeRequest()); });
    expect(result.current.attentionTarget).not.toBeNull();
    expect(result.current.generation).toBe(1);

    rerender({ modelId: 'vrm:other' });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.phase).toBe('idle');
    expect(result.current.snapshot.sessionId).toBeNull();
    expect(result.current.decision).toBeNull();

    let stale: ApproachDecision = null!;
    act(() => {
      stale = result.current.onArrival({ movementId: first.movementId!, windowGeneration: 3 }, 1300);
    });
    expect(stale).toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
    expect(result.current.attentionTarget).toBeNull();

    act(() => { first = result.current.begin(makeRequest()); });
    expect(result.current.attentionTarget).not.toBeNull();
    expect(result.current.generation).toBe(2);
    unmount();

    const cancelSpy = vi.spyOn(ApproachController.prototype, 'cancel');
    try {
      const second = setup(clock);
      act(() => { second.result.current.begin(makeRequest()); });
      second.unmount();
      expect(cancelSpy).toHaveBeenCalledWith('unmounted');
    } finally {
      cancelSpy.mockRestore();
    }
  });

  it('本地会话 origin：缺省 user-request，显式 background 透传', () => {
    const clock = { now: 1200 };
    const bg = setup(clock, { origin: 'background' });
    act(() => { bg.result.current.begin(makeRequest()); });
    expect(bg.result.current.origin).toBe('background');
    const dflt = setup(clock);
    act(() => { dflt.result.current.begin(makeRequest()); });
    expect(dflt.result.current.origin).toBe('user-request');
  });

  it('非法 begin / 无有效几何输入 fail-closed，不产生 attentionTarget', () => {
    const clock = { now: 1200 };
    const { result } = setup(clock);
    let rejected: ApproachDecision = null!;
    act(() => { rejected = result.current.begin(makeRequest({ target: { bad: true } })); });
    expect(rejected).toMatchObject({ outcome: 'rejected', accepted: false, reason: 'invalid-target' });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.phase).toBe('idle');

    act(() => {
      result.current.begin(makeRequest({
        target: makeTarget({ targetRect: { ...rect, geometryVersion: 6 } }),
      }));
    });
    expect(result.current.phase).toBe('looking');
    expect(result.current.attentionTarget).toBeNull();
  });
});

describe('v7.9 usePetApproachAttention 声明式请求与生命周期信号', () => {
  it('request 驱动 begin，目标更新重建会话，null 清除，睡眠/安静期间不启动，恢复后重新开始', () => {
    const clock = { now: 1200 };
    const request = makeRequest();
    const { result, rerender } = setup(clock, { request });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).toMatchObject({ generation: 1, rect: { x: 600 } });

    const next = makeRequest({
      target: makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 500 } }),
    });
    rerender({ request: next });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).toMatchObject({ generation: 2, rect: { x: 500 } });

    rerender({ request: null });
    expect(result.current.phase).toBe('stopped');
    expect(result.current.attentionTarget).toBeNull();

    rerender({ request: next, sleeping: true });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.snapshot.sessionId).toBeNull();

    rerender({ request: next, sleeping: false });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).not.toBeNull();

    rerender({ request: next, quiet: true });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.snapshot.stopReason).toBe('quiet');

    rerender({ request: next, quiet: false });
    expect(result.current.attentionTarget).not.toBeNull();

    rerender({ modelId: 'vrm:other', request: next });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).not.toBeNull();
    expect(result.current.generation).toBeGreaterThan(3);
  });

  it('过期在渲染与调用时校验（无定时器）：时钟推进后返回 null，到达调用触发过期停止', () => {
    const clock = { now: 1200 };
    const request = makeRequest({ target: makeTarget({ expiresAt: 2000 }) });
    const { result, rerender } = setup(clock, { request });
    expect(result.current.attentionTarget).not.toBeNull();

    clock.now = 2000;
    rerender({ request });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.phase).toBe('approaching');

    let expired: ApproachDecision = null!;
    act(() => {
      expired = result.current.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 });
    });
    expect(expired).toMatchObject({ outcome: 'stopped', reason: 'target-expired' });
    expect(result.current.phase).toBe('stopped');
    expect(result.current.attentionTarget).toBeNull();

    clock.now = 2100;
    rerender({ request });
    expect(result.current.attentionTarget).toBeNull();
  });
});
