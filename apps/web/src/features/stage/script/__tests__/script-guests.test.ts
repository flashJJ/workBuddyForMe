import { describe, expect, it } from 'vitest';
import type { ScriptCastGuest } from '../script-cast';
import { guestPhaseSignature, resolveGuestPhases } from '../cues/guest-phases';

const guest = (over: Partial<ScriptCastGuest> = {}): ScriptCastGuest => ({
  id: 'neighbor',
  slot: 'guest1',
  model: 'vrm:builtin:feibi',
  name: '邻居',
  entranceAt: 2000,
  exitAt: 10_000,
  scale: { from: 0.82, to: 1, durationMs: 600 },
  ...over,
});

describe('v6.12：客串排期', () => {
  it('入场前隐藏、窗口内显示、exitAt 后隐藏', () => {
    const phases = resolveGuestPhases([guest()], 500, false);
    expect(phases[0]).toMatchObject({ slot: 'guest1', active: false, opacity: 0, scale: 0.82 });

    expect(resolveGuestPhases([guest()], 3000, false)[0]).toMatchObject({
      active: true,
      opacity: 1,
      scale: 1,
    });

    expect(resolveGuestPhases([guest()], 10_000, false)[0]).toMatchObject({
      active: false,
      opacity: 0,
    });
  });

  it('场景结束强制退场；未声明 exitAt 时演到结束', () => {
    const phase = resolveGuestPhases([guest({ exitAt: null })], 9999, true)[0];
    expect(phase?.active).toBe(false);
    expect(resolveGuestPhases([guest({ exitAt: null })], 9999, false)[0]?.active).toBe(true);
  });

  it('签名只在 active 翻转时变化', () => {
    const before = resolveGuestPhases([guest()], 500, false);
    const inside = resolveGuestPhases([guest()], 5000, false);
    expect(guestPhaseSignature(before)).not.toBe(guestPhaseSignature(inside));
    expect(guestPhaseSignature(inside)).toBe(guestPhaseSignature(resolveGuestPhases([guest()], 8000, false)));
  });
});
