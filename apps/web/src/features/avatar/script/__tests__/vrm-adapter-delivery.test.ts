import { describe, expect, it, vi } from 'vitest';
import { adaptCueToIntent, type Cue, type IntentEnvelope } from '@wbfm/shared/schemas';
import { VrmCueAdapter } from '../adapters/vrm-adapter';
import type { CueLogEntry } from '../director';

const cue: Cue = { kind: 'expression', tag: 'joy' };
const entry: CueLogEntry = {
  sceneId: 'scene.delivery', at: 0, beatAt: 0, track: 'face', cue,
};
const envelope: IntentEnvelope = adaptCueToIntent(cue, {
  intentId: 'cue-vrm-1', activityId: 'activity-vrm-1', sceneId: 'scene.delivery',
  generation: 1, createdAt: 1,
})!;

function setup(flashExpression: () => void) {
  const adapter = new VrmCueAdapter({
    controller: { flashExpression },
  });
  return adapter;
}

describe('VrmCueAdapter delivery receipts', () => {
  it('有 envelope 时成功记 dispatched；不记录 payload，也不声称播放完成', () => {
    const adapter = setup(vi.fn());
    adapter.execute(entry, () => 0, envelope);
    expect(adapter.getDeliveries()).toEqual([expect.objectContaining({
      intentId: 'cue-vrm-1', activityId: 'activity-vrm-1',
      sceneId: 'scene.delivery', kind: 'expression', channels: ['face'],
      status: 'dispatched',
    })]);
    expect(JSON.stringify(adapter.getDeliveries())).not.toContain('joy');
  });

  it('控制器抛错记 failed/异常名后继续向 Director 抛出；无 envelope 不记', () => {
    const adapter = setup(() => { throw new RangeError('private controller detail'); });
    expect(() => adapter.execute(entry, () => 0, envelope)).toThrow('private controller detail');
    expect(adapter.getDeliveries()[0]).toMatchObject({
      intentId: 'cue-vrm-1', status: 'failed', reason: 'RangeError',
    });
    expect(JSON.stringify(adapter.getDeliveries())).not.toContain('private controller detail');

    const healthy = setup(vi.fn());
    expect(() => healthy.execute(entry, () => 0)).not.toThrow();
    expect(healthy.getDeliveries()).toEqual([]);
  });
});
