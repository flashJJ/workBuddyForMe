import { describe, expect, it, vi } from 'vitest';
import {
  cueTrack,
  type CameraPreset,
  type Cue,
  type StagePoint,
} from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../director';
import { VrmCueAdapter, type VrmCueTarget } from './vrm-adapter';

class StageController implements VrmCueTarget {
  moves: Array<{ target: StagePoint; durationMs?: number }> = [];
  facings: number[] = [];
  cameras: Array<{ preset: CameraPreset; target?: string; durationMs?: number }> = [];
  stops = 0;
  resets = 0;

  flashExpression(): void {}
  moveStageTo(target: StagePoint, options?: { durationMs?: number }): void {
    this.moves.push({ target, durationMs: options?.durationMs });
  }
  stopStageMove(): void {
    this.stops += 1;
  }
  setStageFacing(yaw: number): void {
    this.facings.push(yaw);
  }
  setCamera(preset: CameraPreset, options?: { target?: string; durationMs?: number }): void {
    this.cameras.push({ preset, target: options?.target, durationMs: options?.durationMs });
  }
  resetCamera(): void {
    this.resets += 1;
  }
}

function entry(cue: Cue, sceneId = 'stage.scene', beatAt = 0): CueLogEntry {
  return { sceneId, at: beatAt, beatAt, track: cueTrack(cue) ?? 'body', cue };
}

describe('VrmCueAdapter 走位与镜头（M2）', () => {
  it('move 槽位目标转米制并带默认时长，场景结束停走位', () => {
    const controller = new StageController();
    const adapter = new VrmCueAdapter({ controller });
    adapter.execute(
      entry({ kind: 'move', to: { slot: 'right' }, facing: 'camera' }),
      () => 0,
    );

    expect(controller.moves).toEqual([{ target: { x: 1.2, z: 0 }, durationMs: 1200 }]);
    expect(controller.facings).toEqual([0]);

    adapter.end('stage.scene', 'complete');
    expect(controller.stops).toBe(1);
  });

  it('move 越界/未知槽位被拒绝，不调用控制器', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const controller = new StageController();
    const adapter = new VrmCueAdapter({ controller });

    adapter.execute(entry({ kind: 'move', to: { x: 4.2, z: 0 } }), () => 0);
    adapter.execute(entry({ kind: 'move', to: { slot: 'missing' } }), () => 0);
    expect(controller.moves).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('v1 目标：away-from-pointer 与速度时长', () => {
    const controller = new StageController();
    const adapter = new VrmCueAdapter({
      controller,
      getPointer: () => ({ x: 0.5, y: 0 }),
    });
    adapter.execute(
      entry({ kind: 'move', target: 'away-from-pointer', speed: 'run' }),
      () => 0,
    );
    expect(controller.moves).toEqual([{ target: { x: -0.6, z: 0 }, durationMs: 700 }]);
  });

  it('camera 受最短停留与单场上限约束，场景结束复位', () => {
    const controller = new StageController();
    const adapter = new VrmCueAdapter({ controller });

    adapter.execute(entry({ kind: 'camera', preset: 'wide' }, 's', 0), () => 0);
    adapter.execute(entry({ kind: 'camera', preset: 'close', target: 'actor:ranka' }, 's', 400), () => 0);
    adapter.execute(entry({ kind: 'camera', preset: 'medium' }, 's', 900), () => 0);

    expect(controller.cameras).toEqual([
      { preset: 'wide', target: undefined, durationMs: undefined },
      { preset: 'medium', target: undefined, durationMs: undefined },
    ]);

    adapter.end('s', 'complete');
    expect(controller.resets).toBe(1);
  });

  it('控制器缺少走位/镜头能力时告警跳过，不中断其它 cue', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const expressions: string[] = [];
    const adapter = new VrmCueAdapter({
      controller: {
        flashExpression: (tag) => expressions.push(tag),
      },
    });

    adapter.execute(entry({ kind: 'move', to: { slot: 'center' } }), () => 0);
    adapter.execute(entry({ kind: 'camera', preset: 'wide' }), () => 0);
    adapter.execute(entry({ kind: 'expression', tag: 'joy' }), () => 0);

    expect(expressions).toEqual(['joy']);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
