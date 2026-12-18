import { describe, expect, it } from 'vitest';
import {
  INDICATOR_EXTERNAL_GATE_KEYS,
  INDICATOR_EXTERNAL_INVALIDATION_REASONS,
  deriveExternalGateSignalsFromReadonlyState,
  evaluateExternalIndicatorGate,
  mergeExternalGateSignals,
  normalizeExternalGateSignals,
  parseIndicatorExternalSignal,
  resolveExternalIndicatorSignal,
  type IndicatorExternalSignal,
} from '../external-indicator-signals';

const SESSION = 'target-1@4:s1:1';

describe('v7.9 Task 6 外部信号契约严格校验', () => {
  it('仅接受四类外部失效原因与 meeting/game 布尔门控信号', () => {
    expect([...INDICATOR_EXTERNAL_INVALIDATION_REASONS]).toEqual([
      'occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere',
    ]);
    expect([...INDICATOR_EXTERNAL_GATE_KEYS]).toEqual(['meeting', 'game']);
    for (const reason of INDICATOR_EXTERNAL_INVALIDATION_REASONS) {
      expect(parseIndicatorExternalSignal({ type: 'invalidation', sessionKey: SESSION, reason }))
        .toEqual({ type: 'invalidation', sessionKey: SESSION, reason });
    }
    expect(parseIndicatorExternalSignal({
      type: 'gate', sessionKey: SESSION, key: 'meeting', active: true,
    })).toEqual({ type: 'gate', sessionKey: SESSION, key: 'meeting', active: true });
    expect(parseIndicatorExternalSignal({
      type: 'gate', sessionKey: SESSION, key: 'game', active: false,
    })).toEqual({ type: 'gate', sessionKey: SESSION, key: 'game', active: false });
  });

  it('非法类型/枚举/布尔/sessionKey 整条丢弃，绝不宽松转换', () => {
    const invalid: unknown[] = [
      null, undefined, 'occluded', 1, [], {},
      { type: 'other', sessionKey: SESSION, reason: 'occluded' },
      { type: 'invalidation', sessionKey: SESSION, reason: 'expired' },
      { type: 'invalidation', sessionKey: SESSION, reason: 'cancelled' },
      { type: 'invalidation', sessionKey: SESSION, reason: 'unknown' },
      { type: 'invalidation', sessionKey: SESSION, reason: 1 },
      { type: 'invalidation', sessionKey: '', reason: 'occluded' },
      { type: 'invalidation', sessionKey: ' s1', reason: 'occluded' },
      { type: 'invalidation', sessionKey: 's1 ', reason: 'occluded' },
      { type: 'invalidation', sessionKey: 'x'.repeat(201), reason: 'occluded' },
      { type: 'invalidation', sessionKey: 1, reason: 'occluded' },
      { type: 'gate', sessionKey: SESSION, key: 'sleeping', active: true },
      { type: 'gate', sessionKey: SESSION, key: 'meeting', active: 'true' },
      { type: 'gate', sessionKey: SESSION, key: 'game', active: 1 },
      { type: 'gate', sessionKey: SESSION, key: 'game' },
      { type: 'gate', sessionKey: '', key: 'game', active: true },
    ];
    for (const raw of invalid) expect(parseIndicatorExternalSignal(raw)).toBeNull();
  });

  it('resolve 仅匹配当前 active session；旧 session 或空会话一律 null', () => {
    const occluded: IndicatorExternalSignal = {
      type: 'invalidation', sessionKey: SESSION, reason: 'occluded',
    };
    expect(resolveExternalIndicatorSignal(occluded, SESSION)).toEqual({ invalidate: 'occluded' });
    expect(resolveExternalIndicatorSignal({
      type: 'gate', sessionKey: SESSION, key: 'game', active: true,
    }, SESSION)).toEqual({ gate: { key: 'game', active: true } });
    expect(resolveExternalIndicatorSignal(occluded, 'target-1@5:s2:2')).toBeNull();
    expect(resolveExternalIndicatorSignal(occluded, null)).toBeNull();
    expect(resolveExternalIndicatorSignal(occluded, '')).toBeNull();
    expect(resolveExternalIndicatorSignal({ type: 'invalidation', sessionKey: SESSION, reason: 'bad' }, SESSION))
      .toBeNull();
  });
});

describe('v7.9 Task 6 门控信号严格布尔与只读状态映射', () => {
  it('只有 === true 才生效；非法/缺省值不阻断', () => {
    expect(normalizeExternalGateSignals({ meeting: true, game: true }))
      .toEqual({ meeting: true, game: true });
    expect(normalizeExternalGateSignals({ meeting: 'true', game: 1 }))
      .toEqual({ meeting: false, game: false });
    expect(normalizeExternalGateSignals({ meeting: false, game: false }))
      .toEqual({ meeting: false, game: false });
    expect(normalizeExternalGateSignals(null)).toEqual({ meeting: false, game: false });
    expect(normalizeExternalGateSignals([true, true])).toEqual({ meeting: false, game: false });
    expect(normalizeExternalGateSignals('meeting')).toEqual({ meeting: false, game: false });
  });

  it('可选只读状态仅识别明确 active，缺失/未知不推断', () => {
    expect(deriveExternalGateSignalsFromReadonlyState({ meeting: true, game: false }))
      .toEqual({ meeting: true, game: false });
    expect(deriveExternalGateSignalsFromReadonlyState({ meeting: { status: 'active' } }))
      .toEqual({ meeting: true, game: false });
    for (const status of ['connecting', 'finished', 'aborted', '', null, 1]) {
      expect(deriveExternalGateSignalsFromReadonlyState({ meeting: { status } }).meeting).toBe(false);
    }
    expect(deriveExternalGateSignalsFromReadonlyState({ meeting: 'active' }).meeting).toBe(false);
    expect(deriveExternalGateSignalsFromReadonlyState({ game: { active: true } }).game).toBe(true);
    expect(deriveExternalGateSignalsFromReadonlyState({ game: { status: 'active' } }).game).toBe(true);
    expect(deriveExternalGateSignalsFromReadonlyState({ game: { active: 'true' } }).game).toBe(false);
    expect(deriveExternalGateSignalsFromReadonlyState({ game: [true] }).game).toBe(false);
    expect(deriveExternalGateSignalsFromReadonlyState(null))
      .toEqual({ meeting: false, game: false });
    expect(deriveExternalGateSignalsFromReadonlyState('meeting'))
      .toEqual({ meeting: false, game: false });
  });
});

describe('v7.9 Task 6 外部 gate 合并与优先级', () => {
  it('合并只做加法：保留 base 其余门控、不清除既有 true、不改写/不携带 origin', () => {
    const merged = mergeExternalGateSignals(
      { sleeping: true, speaking: true, busy: true, meeting: true },
      { meeting: false, game: true },
    );
    expect(merged).toEqual({
      sleeping: true, quiet: false, voiceActive: false, speaking: true,
      meeting: true, game: true, busy: true, dnd: false,
    });
    expect('origin' in merged).toBe(false);
    expect(mergeExternalGateSignals(null, { meeting: 'true' })).toEqual({
      sleeping: false, quiet: false, voiceActive: false, speaking: false,
      meeting: false, game: false, busy: false, dnd: false,
    });
  });

  it('sleeping/quiet 优先于外部 meeting/game；background 始终被阻断', () => {
    const base = { origin: 'background' as const };
    expect(evaluateExternalIndicatorGate({ ...base, sleeping: true }, { meeting: true }))
      .toMatchObject({ allow: false, reason: 'sleeping', origin: 'background' });
    expect(evaluateExternalIndicatorGate({ ...base, quiet: true }, { game: true }))
      .toMatchObject({ allow: false, reason: 'quiet' });
    expect(evaluateExternalIndicatorGate({ ...base, meeting: true }, { game: true }))
      .toMatchObject({ allow: false, reason: 'meeting' });
    expect(evaluateExternalIndicatorGate({ ...base, speaking: true, busy: true }, { meeting: true }))
      .toMatchObject({ allow: false, reason: 'meeting' });
    expect(evaluateExternalIndicatorGate({ ...base, speaking: true }, { game: true }))
      .toMatchObject({ allow: false, reason: 'game' });
    expect(evaluateExternalIndicatorGate(base, { meeting: true }))
      .toMatchObject({ allow: false, reason: 'meeting', origin: 'background' });
    expect(evaluateExternalIndicatorGate(base, { game: true }))
      .toMatchObject({ allow: false, reason: 'game', origin: 'background' });
    expect(evaluateExternalIndicatorGate({ ...base, meeting: true }, { meeting: false }))
      .toMatchObject({ allow: false, reason: 'meeting' });
  });

  it('user-request 可绕过 meeting/game/speaking/busy/dnd，但睡眠/安静仍优先拒绝；无信号回归', () => {
    expect(evaluateExternalIndicatorGate(
      { origin: 'user-request', speaking: true, busy: true, dnd: true },
      { meeting: true, game: true },
    )).toMatchObject({ allow: true, reason: 'user-request', origin: 'user-request' });
    expect(evaluateExternalIndicatorGate(
      { origin: 'user-request', sleeping: true },
      { meeting: true },
    )).toMatchObject({ allow: false, reason: 'sleeping' });
    expect(evaluateExternalIndicatorGate(
      { origin: 'user-request', quiet: true },
      { game: true },
    )).toMatchObject({ allow: false, reason: 'quiet' });
    expect(evaluateExternalIndicatorGate({ origin: 'background' }, null))
      .toMatchObject({ allow: true, reason: 'background-idle', origin: 'background' });
    expect(evaluateExternalIndicatorGate({ origin: 'background' }, { meeting: 'true' }))
      .toMatchObject({ allow: true, reason: 'background-idle' });
    expect(evaluateExternalIndicatorGate({ origin: 'user-request' }, null))
      .toMatchObject({ allow: true, reason: 'user-request' });
    expect(evaluateExternalIndicatorGate(null, { meeting: true }))
      .toMatchObject({ allow: false, reason: 'invalid-gate' });
  });
});
