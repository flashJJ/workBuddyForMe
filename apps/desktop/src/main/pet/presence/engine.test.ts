import { describe, expect, it } from 'vitest';
import type { PetActivitySample } from '@wbfm/shared/pet';
import {
  PetPresenceEngine,
  PRESENCE_AWAY_AFTER_MS,
  PRESENCE_IDLE_AFTER_MS,
  rawPresenceState,
} from './engine';

function sample(overrides: Partial<PetActivitySample> = {}): PetActivitySample {
  return {
    at: 0,
    mousePxPerSec: 0,
    idleSeconds: 0,
    locked: false,
    keysPerMin: 0,
    typing: false,
    ...overrides,
  };
}

describe('rawPresenceState（v5.6 在场阈值）', () => {
  it('active / idle / away 按灵敏度分档', () => {
    expect(rawPresenceState(sample({ idleSeconds: 0 }), 'balanced')).toBe('active');
    expect(rawPresenceState(sample({ idleSeconds: PRESENCE_IDLE_AFTER_MS / 1000 }), 'balanced')).toBe('idle');
    expect(rawPresenceState(sample({ idleSeconds: PRESENCE_AWAY_AFTER_MS / 1000 }), 'balanced')).toBe('away');
    expect(rawPresenceState(sample({ idleSeconds: 30 }), 'high')).toBe('idle');
    expect(rawPresenceState(sample({ idleSeconds: 30 }), 'low')).toBe('active');
  });

  it('锁屏直接 away', () => {
    expect(rawPresenceState(sample({ locked: true, idleSeconds: 0 }), 'balanced')).toBe('away');
  });
});

describe('PetPresenceEngine（v5.6 滞回）', () => {
  it('away → active 需 5s 滞回；active → idle 需 15s 滞回', () => {
    const engine = new PetPresenceEngine(() => 0);
    const active = sample({ at: 0, mousePxPerSec: 120 });
    expect(engine.update(active, 'balanced')).toBeNull();
    const activated = engine.update({ ...active, at: 5_000 }, 'balanced');
    expect(activated).toMatchObject({ state: 'active', since: 5_000 });
    expect(activated!.intensity).toBeGreaterThan(0);

    const idle = sample({ at: 6_000, idleSeconds: 60 });
    expect(engine.update(idle, 'balanced')).toBeNull();
    expect(engine.update({ ...idle, at: 20_999 }, 'balanced')).toBeNull();
    const idled = engine.update({ ...idle, at: 21_000 }, 'balanced');
    expect(idled).toMatchObject({ state: 'idle', since: 21_000 });
  });

  it('idle → away 需 5s 滞回；reset 回到 away', () => {
    const engine = new PetPresenceEngine(() => 0);
    const idle = sample({ at: 0, idleSeconds: 60 });
    engine.update(idle, 'balanced');
    engine.update({ ...idle, at: 15_000 }, 'balanced');

    const away = sample({ at: 16_000, idleSeconds: 120 });
    expect(engine.update(away, 'balanced')).toBeNull();
    const awayEvent = engine.update({ ...away, at: 21_000 }, 'balanced');
    expect(awayEvent).toMatchObject({ state: 'away', since: 21_000 });

    engine.reset(30_000);
    expect(engine.current()).toMatchObject({ state: 'away', since: 30_000 });
  });

  it('同态样本不重复发事件，pending 会被新目标态覆盖', () => {
    const engine = new PetPresenceEngine(() => 0);
    const active = sample({ at: 0 });
    engine.update(active, 'balanced');
    // 中途回到 idle，active pending 被覆盖
    engine.update(sample({ at: 1_000, idleSeconds: 60 }), 'balanced');
    expect(engine.update(sample({ at: 7_000, idleSeconds: 0 }), 'balanced')).toBeNull();
    const event = engine.update(sample({ at: 12_000, idleSeconds: 0 }), 'balanced');
    expect(event?.state).toBe('active');
    expect(engine.update(sample({ at: 13_000, idleSeconds: 0 }), 'balanced')).toBeNull();
  });

  it('v5.7：active 内打字开始/结束产生同态事件，且不重复', () => {
    const engine = new PetPresenceEngine(() => 0);
    const active = sample({ at: 0 });
    engine.update(active, 'balanced');
    engine.update({ ...active, at: 5_000 }, 'balanced');

    const start = engine.update({ ...active, at: 6_000, typing: true }, 'balanced');
    expect(start).toMatchObject({ state: 'active', typing: true });
    expect(engine.update({ ...active, at: 6_500, typing: true }, 'balanced')).toBeNull();
    const stop = engine.update({ ...active, at: 7_000, typing: false }, 'balanced');
    expect(stop).toMatchObject({ state: 'active', typing: false });
  });

  it('v7.66：活跃期鼠标移动按 9s 节流发轻互动脉冲，打字期间不打扰', () => {
    const engine = new PetPresenceEngine(() => 0);
    engine.update(sample({ at: 0, mousePxPerSec: 300 }), 'balanced');
    const activeAt = engine.update(sample({ at: 5_000, mousePxPerSec: 300 }), 'balanced');
    expect(activeAt).toMatchObject({ state: 'active' });
    expect(activeAt?.activity).toBeUndefined();
    // 切换活跃后 9s 内不再发脉冲（避免刚回来就连续弹）
    expect(engine.update(sample({ at: 13_999, mousePxPerSec: 300 }), 'balanced')).toBeNull();
    const pulse = engine.update(sample({ at: 14_000, mousePxPerSec: 300 }), 'balanced');
    expect(pulse).toMatchObject({ state: 'active', typing: false, activity: 'mouse' });
    expect(pulse!.intensity).toBeGreaterThan(0);
    expect(engine.update(sample({ at: 14_250, mousePxPerSec: 300 }), 'balanced')).toBeNull();
    // 鼠标近乎静止不发脉冲
    expect(engine.update(sample({ at: 23_000, mousePxPerSec: 10 }), 'balanced')).toBeNull();
    // 打字开始/结束的同态事件会重置节拍；打字中不叠加鼠标脉冲
    const typingStart = engine.update(sample({ at: 24_000, typing: true, mousePxPerSec: 300 }), 'balanced');
    expect(typingStart).toMatchObject({ state: 'active', typing: true });
    expect(typingStart?.activity).toBeUndefined();
    expect(engine.update(sample({ at: 34_000, typing: true, mousePxPerSec: 300 }), 'balanced')).toBeNull();
    const typingStop = engine.update(sample({ at: 35_000, mousePxPerSec: 300 }), 'balanced');
    expect(typingStop).toMatchObject({ state: 'active', typing: false });
    expect(typingStop?.activity).toBeUndefined();
    const nextPulse = engine.update(sample({ at: 44_000, mousePxPerSec: 300 }), 'balanced');
    expect(nextPulse).toMatchObject({ activity: 'mouse', typing: false });
  });
});
