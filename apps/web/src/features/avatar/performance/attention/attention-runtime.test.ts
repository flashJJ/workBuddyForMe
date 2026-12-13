import { describe, expect, it } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { VrmAttentionRuntime, type AttentionTurnInput } from './attention-runtime';
import { TurnState } from '../turn';

const NOW = 1_700_000_000_000;
const BASE: AttentionTurnInput = {
  now: NOW, dt: 1 / 30, sleeping: false, bodyYaw: 0,
  lookAtAvailable: true, headAvailable: true,
};

function target(source: AttentionTarget['source'], yaw: number, generation = 1): AttentionTarget {
  return {
    kind: 'yaw', source, attentionId: `${source}-${generation}`, generation, yaw,
    observedAt: NOW, expiresAt: source === 'privacy' || source === 'sleep' ? null : NOW + 3_600_000,
  };
}

function advance(runtime: VrmAttentionRuntime, turn: TurnState, input: Partial<AttentionTurnInput> = {}): void {
  const next = { ...BASE, ...input };
  runtime.prepareTurn(turn, next);
  turn.update(next.dt);
}

describe('VrmAttentionRuntime release/mute regressions', () => {
  it('清除目标后的释放期使用 Director 的 lastYaw，而不是 target=0 + 当前 bodyYaw 反向计算', () => {
    const runtime = new VrmAttentionRuntime();
    const turn = new TurnState();
    runtime.setTarget(target('debug', 1.8));
    for (let i = 0; i < 180; i += 1) {
      advance(runtime, turn, { now: NOW + i * 33, bodyYaw: turn.yaw });
    }
    runtime.resolve({ delta: turn.yaw }, 1, true, true);
    expect(turn.yaw).toBeCloseTo(1.8, 1);

    runtime.clear('debug');
    advance(runtime, turn, { now: NOW + 10_000, bodyYaw: turn.yaw });
    runtime.resolve({ delta: turn.yaw }, 1, true, true);
    const decision = runtime.current!;
    expect(decision.attentionId).toBeNull();
    expect(decision.gazeWeight).toBeGreaterThan(0.5);
    expect(runtime.headAngles?.headYaw).toBeCloseTo(decision.remainingHeadYaw, 6);
    expect(runtime.headAngles?.headYaw).toBeGreaterThan(0.2);
  });

  it('privacy 首帧静音不关闭通道；清除 privacy 后低优先级目标自动恢复', () => {
    const runtime = new VrmAttentionRuntime();
    const turn = new TurnState();
    runtime.setTarget(target('task', 0.8));
    advance(runtime, turn);
    runtime.setTarget(target('privacy', 0));
    advance(runtime, turn, { now: NOW + 33 });
    expect(runtime.current?.attentionId).toBeNull();
    expect(runtime.current?.gazeWeight).toBe(0);
    expect(runtime.enabled).toBe(true);

    runtime.clear('privacy');
    advance(runtime, turn, { now: NOW + 66 });
    expect(runtime.current?.attentionId).toBe('task-1');
    expect(runtime.current?.gazeWeight).toBe(1);
  });
});
