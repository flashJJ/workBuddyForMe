import { describe, expect, it, vi } from 'vitest';
import { applyStageDirection, type StageRuntimeSetters } from './apply-stage-direction';
import { slotRecord } from '../stage-view/stage-defaults';

function setup() {
  let speech = slotRecord<string | null>(null);
  const setSpeech = vi.fn((updater: unknown) => {
    speech = typeof updater === 'function' ? updater(speech) : updater as typeof speech;
  });
  const setters = {
    setCast: vi.fn(),
    setFocus: vi.fn(),
    setExpressions: vi.fn(),
    setExpressionIntensities: vi.fn(),
    setSpeech,
    setMotions: vi.fn(),
    setLastLine: vi.fn(),
  } as unknown as StageRuntimeSetters;
  return { setters, speech: () => speech };
}

describe('applyStageDirection speech ownership', () => {
  it('new line clears previous speaker before setting the current slot', () => {
    const { setters, speech } = setup();
    applyStageDirection(setters, { t: 'speech', slot: 'left', text: 'old', seq: 1 });
    expect(speech().left).toBe('old');

    applyStageDirection(setters, { t: 'speech', slot: 'right', text: 'new', seq: 2 });
    expect(speech()).toMatchObject({ left: null, center: null, right: 'new' });
  });

  it('speech ttl 随指令保留给 controller 调度', () => {
    const { setters } = setup();
    applyStageDirection(setters, { t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 4200 });
    // applyStageDirection 只负责写入字幕；定时器由 useStageController 管理。
    expect(setters.setSpeech).toHaveBeenCalledTimes(1);
  });

  it('cast reset clears all stale speech', () => {
    const { setters, speech } = setup();
    applyStageDirection(setters, { t: 'speech', slot: 'left', text: 'old', seq: 1 });
    applyStageDirection(setters, { t: 'cast', members: [] });
    expect(Object.values(speech()).every((value) => value === null)).toBe(true);
  });
});
