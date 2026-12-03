// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StageCastMember } from '@wbfm/shared/schemas';
import { useTheaterReadiness } from '../use-theater-readiness';

const cast = [
  {
    slot: 'center',
    kind: 'assistant',
    refId: 'xuetuan',
    displayName: '雪团',
    avatarModelId: 'vrm:builtin:xuetuan',
    expression: 'neutral',
  },
  {
    slot: 'guest1',
    kind: 'assistant',
    refId: 'guest:neighbor',
    displayName: '邻居',
    avatarModelId: 'vrm:builtin:feibi',
    expression: 'neutral',
  },
] as StageCastMember[];

describe('v6.13 M2：剧场就绪与失败席位', () => {
  it('加载失败也计入就绪，并暴露 failedSlots', () => {
    const { result } = renderHook(() => useTheaterReadiness(cast, true));
    act(() => result.current.markFailed('guest1'));
    act(() => result.current.markReady('center'));

    expect(result.current.ready).toBe(true);
    expect(result.current.failedSlots).toEqual(['guest1']);
  });
});
