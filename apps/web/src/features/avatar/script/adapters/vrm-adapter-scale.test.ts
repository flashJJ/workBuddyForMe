import { describe, expect, it, vi } from 'vitest';
import { cueTrack, type Cue } from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../director';
import { VrmCueAdapter, type VrmCueTarget } from './vrm-adapter';

class ScaleController implements VrmCueTarget {
  scales: Array<{ multiplier: number; durationMs?: number }> = [];

  flashExpression(): void {}
  setScale(multiplier: number, options?: { durationMs?: number }): void {
    this.scales.push({ multiplier, durationMs: options?.durationMs });
  }
}

function entry(cue: Cue, sceneId = 'scale.scene'): CueLogEntry {
  return { sceneId, at: 0, beatAt: 0, track: cueTrack(cue) ?? 'body', cue };
}

describe('VrmCueAdapter scale cue（v6.11）', () => {
  it('放大后场景结束回落到 1（600ms）', () => {
    const controller = new ScaleController();
    const adapter = new VrmCueAdapter({ controller });
    adapter.execute(entry({ kind: 'scale', to: 1.4, durationMs: 1200 }), () => 0);
    expect(controller.scales).toEqual([{ multiplier: 1.4, durationMs: 1200 }]);

    adapter.end('scale.scene', 'complete');
    expect(controller.scales[1]).toEqual({ multiplier: 1, durationMs: 600 });
  });

  it('returnOnEnd=false 时保留尺寸', () => {
    const controller = new ScaleController();
    const adapter = new VrmCueAdapter({ controller });
    adapter.execute(entry({ kind: 'scale', to: 0.9, returnOnEnd: false }), () => 0);
    adapter.end('scale.scene', 'complete');
    expect(controller.scales).toEqual([{ multiplier: 0.9, durationMs: 800 }]);
  });

  it('控制器缺失能力时只告警，不中断整场', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const adapter = new VrmCueAdapter({ controller: { flashExpression: () => {} } });
    expect(() => adapter.execute(entry({ kind: 'scale', to: 1.2 }), () => 0)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
