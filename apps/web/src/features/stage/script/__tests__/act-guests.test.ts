import { describe, expect, it } from 'vitest';
import { resolveActGuestPhases } from '../cues/guest-phases';
import type { ScriptCastGuest } from '../script-cast';

/**
 * v6.16 M1：多幕换景后的客串在场列表（纯函数）。
 */
function guest(id: string, slot: ScriptCastGuest['slot']): ScriptCastGuest {
  return {
    id,
    slot,
    model: 'vrm:builtin:feibi',
    name: id,
    entranceAt: 0,
    exitAt: null,
    scale: { from: 0.82, to: 1, durationMs: 400 },
  };
}

const GUESTS = [guest('neighbor', 'guest1'), guest('courier', 'guest2')];

describe('v6.16 M1：幕内客串在场', () => {
  it('只显示幕声明里的客串，其余隐藏', () => {
    const phases = resolveActGuestPhases(GUESTS, new Set(['courier']), false);
    expect(phases).toEqual([
      {
        slot: 'guest1',
        active: false,
        scale: 0.82,
        opacity: 0,
        durationMs: 400,
      },
      { slot: 'guest2', active: true, scale: 1, opacity: 1, durationMs: 400 },
    ]);
  });

  it('空列表隐藏全部；ended 强制退场', () => {
    expect(resolveActGuestPhases(GUESTS, new Set(), false).every((phase) => !phase.active)).toBe(
      true,
    );
    expect(
      resolveActGuestPhases(GUESTS, new Set(['neighbor']), true).every((phase) => !phase.active),
    ).toBe(true);
  });
});
