import { describe, expect, it, vi } from 'vitest';
import { adaptCueToIntent, type Cue, type IntentEnvelope } from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../director';
import { VrmCueAdapter, type VrmCueTarget } from './vrm-adapter';

type PlayResult = { ok: true } | { ok: false; reason?: string; detail: string };

class FakeMotionController implements VrmCueTarget {
  readonly plays: Array<{ id: string; options?: unknown }> = [];
  readonly vrmaPlays: Array<{ id: string; key: string; options?: { signal?: AbortSignal } }> = [];
  readonly stopped: string[] = [];
  readonly vrmaStops: string[] = [];
  hand: { hand: 'left' | 'right' | 'both' } | null = null;
  playVrma = vi.fn(async (_id: string, _key: string, _options?: { signal?: AbortSignal }): Promise<PlayResult> => ({ ok: true }));

  flashExpression(): void {}

  playMotion(id: string, options?: { loop?: boolean; fadeMs?: number; direction?: 'left' | 'right' }): boolean {
    this.plays.push({ id, options });
    return true;
  }

  stopScriptMotion(id?: string): boolean {
    if (id) this.stopped.push(id);
    return true;
  }

  playVrmaDirective(id: string, key: string, options?: { signal?: AbortSignal }): Promise<PlayResult> {
    this.vrmaPlays.push({ id, key, options });
    return this.playVrma(id, key, options);
  }

  stopVrmaDirective(key?: string): boolean {
    if (key) this.vrmaStops.push(key);
    return true;
  }

  getHandProp() { return this.hand; }
}

function entry(motion: string, sceneId = 'scene.a', direction?: 'left' | 'right'): CueLogEntry {
  const cue = { kind: 'motion', motion, loop: true, fadeMs: 120, ...(direction ? { direction } : {}) } as Cue;
  return { sceneId, at: 0, beatAt: 0, track: 'body', cue };
}

function setup() {
  const controller = new FakeMotionController();
  const adapter = new VrmCueAdapter({ controller });
  return { controller, adapter };
}

describe('VrmCueAdapter U3-3b motion references', () => {
  it('旧 ID 与 procedural: 走原同步槽，并去掉显式别名', () => {
    const { controller, adapter } = setup();
    adapter.execute(entry('motion.wave'), () => 0);
    adapter.execute(entry('procedural:motion.bow'), () => 0);
    expect(controller.plays.map((item) => item.id)).toEqual(['motion.wave', 'motion.bow']);
    expect(controller.vrmaPlays).toEqual([]);
  });

  it('vrma: 与旧 motion: 走异步槽；direction 不伪造变体', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { controller, adapter } = setup();
    adapter.execute(entry('vrma:wave-01', 'a', 'left'), () => 0);
    adapter.execute(entry('motion:old.vrma', 'b'), () => 0);
    expect(controller.vrmaPlays.map((item) => item.id)).toEqual(['vrma:wave-01', 'motion:old.vrma']);
    expect(controller.vrmaPlays[0]?.options).toMatchObject({ loop: true, fadeMs: 120 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('忽略方向'), 'vrma:wave-01', 'left');
    warn.mockRestore();
  });

  it('场景结束 abort 加载并按 requestKey 停止；不同场景不共享 key', () => {
    const { controller, adapter } = setup();
    adapter.execute(entry('vrma:a', 'a'), () => 0);
    adapter.execute(entry('vrma:a', 'b'), () => 0);
    const first = controller.vrmaPlays[0]!;
    const second = controller.vrmaPlays[1]!;
    expect(first.key).not.toBe(second.key);
    adapter.end('a', 'cancel');
    expect(first.options?.signal?.aborted).toBe(true);
    expect(second.options?.signal?.aborted).toBe(false);
    expect(controller.vrmaStops).toEqual([first.key]);
    adapter.end('b', 'complete');
    expect(second.options?.signal?.aborted).toBe(true);
  });

  it('同场景新动作先停旧 VRMA；旧 Promise 失败不得再警告或改新归属', async () => {
    let rejectOld: ((result: PlayResult) => void) | undefined;
    const { controller, adapter } = setup();
    controller.playVrma.mockImplementationOnce(() => new Promise((resolve) => { rejectOld = resolve; }));
    adapter.execute(entry('vrma:old'), () => 0);
    const old = controller.vrmaPlays[0]!;
    adapter.execute(entry('motion.wave'), () => 0);
    expect(old.options?.signal?.aborted).toBe(true);
    expect(controller.vrmaStops).toEqual([old.key]);
    rejectOld?.({ ok: false, reason: 'load-failed', detail: 'late' });
    await Promise.resolve();
    adapter.end('scene.a', 'complete');
    expect(controller.stopped).toEqual(['motion.wave']);
    expect(controller.vrmaStops).toEqual([old.key]);
  });

  it('程序化切到 VRMA 时停掉旧 overlay，避免两套动作叠加', () => {
    const { controller, adapter } = setup();
    adapter.execute(entry('motion.wave'), () => 0);
    adapter.execute(entry('vrma:wave'), () => 0);
    expect(controller.stopped).toEqual(['motion.wave']); // 切换当刻已停，不等收场。
    expect(controller.vrmaPlays).toHaveLength(1);
  });

  it('能力缺失跳过 VRMA 时保留上一个程序化动作及其场景归属', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { controller, adapter } = setup();
    (controller as Partial<VrmCueTarget>).playVrmaDirective = undefined;
    adapter.execute(entry('motion.wave'), () => 0);
    adapter.execute(entry('vrma:blocked'), () => 0);
    adapter.end('scene.a', 'complete');
    expect(controller.stopped).toEqual(['motion.wave']);
    expect(controller.vrmaStops).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('不支持显式 VRMA'), 'vrma:blocked');
    warn.mockRestore();
  });

  it('持物时 VRMA 仍播放（帧运行时 BoneMask 融合），delivery 不记降级', () => {
    const { controller, adapter } = setup();
    controller.hand = { hand: 'right' };
    adapter.execute(entry('vrma:wave'), () => 0);
    expect(controller.vrmaPlays.map((item) => item.id)).toEqual(['vrma:wave']);
    const cue = entry('vrma:wave').cue;
    const envelope: IntentEnvelope = adaptCueToIntent(cue, {
      intentId: 'intent-hold', activityId: 'activity-hold', sceneId: 'scene.a',
      generation: 1, createdAt: 1,
    })!;
    expect(envelope).toBeTruthy();
    const delivered = setup();
    delivered.controller.hand = { hand: 'right' };
    delivered.adapter.execute(entry('vrma:wave'), () => 0, envelope);
    expect(delivered.controller.vrmaPlays).toHaveLength(1);
    expect(delivered.adapter.getDeliveries()).toEqual([expect.objectContaining({
      status: 'dispatched', activityId: 'activity-hold',
    })]);
  });
});
