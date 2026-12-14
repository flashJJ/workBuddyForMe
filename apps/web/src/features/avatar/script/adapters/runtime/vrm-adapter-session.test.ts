import { afterEach, describe, expect, it, vi } from 'vitest';
import { adaptCueToIntent, type Cue } from '@wbfm/shared/schemas';
import { VrmCueAdapter } from '../vrm-adapter';
import { createScriptCueSession, type ScriptCueSession } from '../../intent/cue-session';
import type { CueLogEntry } from '../../director';
import { createPerformanceSessionRuntime } from '@/features/stage/session';

const entry: CueLogEntry = {
  sceneId: 'test.scene', at: 0, beatAt: 0, track: 'face',
  cue: { kind: 'expression', tag: 'joy' } as Cue,
};
const envelope = {
  intent: { intentId: 'i1', activityId: 'a1', channels: ['face'] },
} as never;

describe('VrmCueAdapter shared session', () => {
  afterEach(() => vi.useRealTimers());

  it('拒绝时不执行控制器并记 conflict；end 按 activity 释放', () => {
    const release = vi.fn();
    const cueSession: ScriptCueSession = {
      submit: vi.fn(() => ({
        accepted: false, kind: 'conflict' as const, reason: 'resource-owned',
      })),
      release,
      releaseIntent: vi.fn(),
      leaseIntent: vi.fn(() => null),
    };
    const flashExpression = vi.fn();
    const adapter = new VrmCueAdapter({ controller: { flashExpression }, cueSession });
    adapter.execute(entry, () => 0, envelope);
    expect(flashExpression).not.toHaveBeenCalled();
    expect(adapter.getDeliveries()[0]).toMatchObject({
      status: 'conflict', reason: 'resource-owned',
    });
    adapter.end('test.scene', 'complete', 'a1');
    expect(release).toHaveBeenCalledWith('a1');
  });

  it('face 租约到期按 intentId 释放；end 清理该 play 的未到期定时器', () => {
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const cueSession = createScriptCueSession(runtime);
    const adapter = new VrmCueAdapter({
      controller: { flashExpression: vi.fn() }, cueSession,
    });
    const cue = { kind: 'expression', tag: 'joy', holdMs: 1000 } as Cue;
    const intent = adaptCueToIntent(cue, {
      intentId: 'lease-1', activityId: 'play-1', sceneId: 'test.scene',
      generation: 1, createdAt: 0,
    })!;
    adapter.execute({ ...entry, cue }, () => 0, intent);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(runtime.getSnapshot().claims).toHaveLength(0);

    adapter.execute({ ...entry, cue }, () => 0, intent);
    adapter.end('test.scene', 'complete', 'play-1');
    expect(runtime.getSnapshot().claims).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
