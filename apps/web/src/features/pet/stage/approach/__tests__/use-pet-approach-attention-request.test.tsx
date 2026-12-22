// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ApproachDecision } from '@wbfm/shared/schemas';
import { usePetApproachAttention, type UsePetApproachAttentionOptions } from '../use-pet-approach-attention';
import { makeRequest, makeTarget, rect } from './approach-fixtures';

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
