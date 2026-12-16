import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PET_ROAMING_CONFIG,
  PET_ROAMING_RESUME_GRACE_MS,
  createPetRoamingResumeGateState,
  evaluatePetRoamingPause,
  remainingPetRoamingGraceMs,
  sanitizePetRoamingConfig,
  stepPetRoamingResumeGate,
  type PetRoamingSignalSnapshot,
} from './roaming-policy';

const clearSignals: PetRoamingSignalSnapshot = {
  locked: false,
  suspended: false,
  fullscreen: false,
  meeting: false,
  presentation: false,
  onBattery: false,
  remoteSession: false,
};

function withSignal(overrides: Partial<PetRoamingSignalSnapshot>): PetRoamingSignalSnapshot {
  return { ...clearSignals, ...overrides };
}

describe('v7.8 Task 6 漫游配置与暂停矩阵（TR-6.1/6.2）', () => {
  it('默认配置为关闭、仅当前显示器、保守暂停策略', () => {
    expect(DEFAULT_PET_ROAMING_CONFIG).toEqual({
      enabled: false,
      scope: 'current-display',
      pausePolicy: 'conservative',
    });
  });

  it('配置净化拒绝缺失/非法字段，保留合法关闭与开启', () => {
    expect(sanitizePetRoamingConfig(null)).toBeNull();
    expect(sanitizePetRoamingConfig({ enabled: 'yes', scope: 'current-display', pausePolicy: 'conservative' })).toBeNull();
    expect(sanitizePetRoamingConfig({ enabled: true, scope: 'all', pausePolicy: 'conservative' })).toBeNull();
    expect(sanitizePetRoamingConfig({ enabled: true, scope: 'current-display', pausePolicy: 'loose' })).toBeNull();
    expect(sanitizePetRoamingConfig(DEFAULT_PET_ROAMING_CONFIG)).toEqual(DEFAULT_PET_ROAMING_CONFIG);
    expect(sanitizePetRoamingConfig({
      enabled: true, scope: 'current-display', pausePolicy: 'standard',
    })).toEqual({ enabled: true, scope: 'current-display', pausePolicy: 'standard' });
  });

  it('每种声明的暂停条件都让两种策略暂停并给出原因', () => {
    const cases: Array<[Partial<PetRoamingSignalSnapshot>, string]> = [
      [{ locked: true }, 'locked'],
      [{ suspended: true }, 'suspended'],
      [{ fullscreen: true }, 'fullscreen'],
      [{ meeting: true }, 'meeting'],
      [{ presentation: true }, 'presentation'],
      [{ onBattery: true }, 'battery'],
      [{ remoteSession: true }, 'remote-session'],
    ];
    for (const [override, reason] of cases) {
      for (const policy of ['conservative', 'standard'] as const) {
        const decision = evaluatePetRoamingPause(withSignal(override), policy);
        expect(decision.paused).toBe(true);
        expect(decision.reasons).toContain(reason);
      }
    }
  });

  it('未识别全屏仅在保守策略暂停；standard 明确允许（由 UI 提示仍可能移动）', () => {
    const unknown = withSignal({ fullscreen: null });
    expect(evaluatePetRoamingPause(unknown, 'conservative')).toEqual({
      paused: true, reasons: ['fullscreen-unknown'],
    });
    expect(evaluatePetRoamingPause(unknown, 'standard')).toEqual({ paused: false, reasons: [] });
    // 远程会话检测不到不作为阻塞；确认非全屏也不阻塞
    expect(evaluatePetRoamingPause(withSignal({ remoteSession: null }), 'conservative')).toEqual({
      paused: false, reasons: [],
    });
    expect(evaluatePetRoamingPause(clearSignals, 'conservative')).toEqual({
      paused: false, reasons: [],
    });
  });

  it('多种条件同时出现时原因按固定顺序汇总', () => {
    const decision = evaluatePetRoamingPause(
      withSignal({ locked: true, fullscreen: true, meeting: true, onBattery: true }),
      'conservative',
    );
    expect(decision.reasons).toEqual(['locked', 'fullscreen', 'meeting', 'battery']);
  });

  it('恢复宽限：阻塞期间不恢复，条件解除后需连续满足 3s 才恢复一次', () => {
    let state = createPetRoamingResumeGateState();
    const blocked = evaluatePetRoamingPause(withSignal({ locked: true }), 'conservative');
    let step = stepPetRoamingResumeGate(state, blocked, 0);
    expect(step).toMatchObject({ shouldPause: true, shouldResume: false });
    expect(step.state.blocked).toBe(true);
    state = step.state;

    const clear = evaluatePetRoamingPause(clearSignals, 'conservative');
    step = stepPetRoamingResumeGate(state, clear, 1000);
    expect(step.shouldResume).toBe(false);
    expect(step.state.pendingSince).toBe(1000);
    state = step.state;
    expect(remainingPetRoamingGraceMs(state, 1000)).toBe(PET_ROAMING_RESUME_GRACE_MS);

    step = stepPetRoamingResumeGate(state, clear, 1000 + PET_ROAMING_RESUME_GRACE_MS - 1);
    expect(step.shouldResume).toBe(false);
    expect(remainingPetRoamingGraceMs(step.state, 1000 + PET_ROAMING_RESUME_GRACE_MS - 1)).toBe(1);
    state = step.state;

    step = stepPetRoamingResumeGate(state, clear, 1000 + PET_ROAMING_RESUME_GRACE_MS);
    expect(step.shouldResume).toBe(true);
    expect(step.state.blocked).toBe(false);
    // 已恢复后再次调用不重复触发
    expect(stepPetRoamingResumeGate(step.state, clear, 5000).shouldResume).toBe(false);
  });

  it('宽限期间锁屏/全屏重新出现会重置宽限，不能突然恢复移动', () => {
    let state = stepPetRoamingResumeGate(
      createPetRoamingResumeGateState(),
      evaluatePetRoamingPause(withSignal({ fullscreen: true }), 'conservative'),
      0,
    ).state;
    const clear = evaluatePetRoamingPause(clearSignals, 'conservative');
    state = stepPetRoamingResumeGate(state, clear, 1000).state;
    expect(state.pendingSince).toBe(1000);
    // 2s 后全屏重新出现：重置
    const reappear = evaluatePetRoamingPause(withSignal({ fullscreen: true }), 'conservative');
    const reset = stepPetRoamingResumeGate(state, reappear, 3000);
    expect(reset.shouldPause).toBe(true);
    expect(reset.state.pendingSince).toBeNull();
    state = reset.state;
    // 再次解锁后需要重新计满宽限
    state = stepPetRoamingResumeGate(state, clear, 4000).state;
    expect(stepPetRoamingResumeGate(state, clear, 4000 + PET_ROAMING_RESUME_GRACE_MS - 1).shouldResume).toBe(false);
    expect(stepPetRoamingResumeGate(state, clear, 4000 + PET_ROAMING_RESUME_GRACE_MS).shouldResume).toBe(true);
  });
});
