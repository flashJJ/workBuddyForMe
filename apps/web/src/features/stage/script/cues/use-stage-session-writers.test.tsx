// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SessionIntent } from '@wbfm/shared/schemas';
import { useStageSessionWriters, type StageSessionWriterArgs } from './use-stage-session-writers';

describe('useStageSessionWriters', () => {
  it('face/subtitle/root-local 从 intent.payload 还原参数并调用对应副作用', () => {
    const args = {
      applyMotion: vi.fn(),
      applyExpression: vi.fn(),
      applySubtitle: vi.fn(),
      applyRootMove: vi.fn(),
      applyScene: vi.fn(),
      applyProp: vi.fn(),
      applyScale: vi.fn(),
      applyCamera: vi.fn(),
      applyAudio: vi.fn(),
      clearBody: vi.fn(),
      targets: {
        props: { clear: vi.fn() },
        scenes: { clear: vi.fn() },
        scales: { end: vi.fn(), clear: vi.fn() },
        guests: { end: vi.fn(), reset: vi.fn() },
      },
    } satisfies StageSessionWriterArgs;
    const { result } = renderHook(() => useStageSessionWriters(args));
    const face = { slot: 'center', tag: 'joy', intensity: 2 };
    const subtitle = { slot: 'center', text: '你好', seq: 1, ttlMs: 1000, focus: true };
    const root = { slot: 'center', cue: { kind: 'move' }, cast: {} };

    result.current.face?.({ payload: face } as SessionIntent);
    result.current.subtitle?.({ payload: subtitle } as SessionIntent);
    result.current['root-local']?.({ payload: root } as SessionIntent);
    expect(args.applyExpression).toHaveBeenCalledWith(face);
    expect(args.applySubtitle).toHaveBeenCalledWith(subtitle);
    expect(args.applyRootMove).toHaveBeenCalledWith(root);
  });
});
