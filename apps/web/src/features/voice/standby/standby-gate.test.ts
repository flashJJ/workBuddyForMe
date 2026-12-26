import { describe, expect, it } from 'vitest';
import {
  createStandbyState,
  enterStandby,
  noteStandbyActivity,
  sanitizeStandbyMode,
  setStandbyMode,
  shouldEnterStandby,
  standbyAllowsUpload,
  standbyShouldBuffer,
  wakeStandby,
} from './standby-gate';

describe('v7.39 待机隐私门纯状态机（候选 31）', () => {
  it('默认 off：永不待机，始终允许上传', () => {
    expect(sanitizeStandbyMode('bogus')).toBe('off');
    const state = createStandbyState('off', 1000);
    expect(shouldEnterStandby(state, 1000 + 60_000, 1000)).toBe(false);
    expect(enterStandby(state)).toBe(state);
    expect(standbyAllowsUpload(state)).toBe(true);
    expect(standbyShouldBuffer(state)).toBe(false);
    const active = noteStandbyActivity(state, 2000);
    expect(active.lastActivityAt).toBe(2000);
  });

  it('standby：空闲达到阈值进入待机，fallback 回退点按，待机期禁止上传并仅本地缓冲', () => {
    const state = createStandbyState('standby', 1000);
    expect(shouldEnterStandby(state, 1500, 1000)).toBe(false);
    expect(shouldEnterStandby(state, 2000, 1000)).toBe(true);
    const sleeping = enterStandby(state);
    expect(sleeping.phase).toBe('standby');
    expect(sleeping.fallback).toBe(true);
    expect(standbyAllowsUpload(sleeping)).toBe(false);
    expect(standbyShouldBuffer(sleeping)).toBe(true);
    // 待机中本地噪声/段不刷新活动时间、不自动唤醒
    expect(noteStandbyActivity(sleeping, 9000)).toBe(sleeping);
    expect(shouldEnterStandby(sleeping, 9999, 1000)).toBe(false);

    const awake = wakeStandby(sleeping, 9000);
    expect(awake).toMatchObject({ phase: 'active', fallback: false, lastActivityAt: 9000 });
    expect(standbyAllowsUpload(awake)).toBe(true);
    expect(shouldEnterStandby(awake, 9999, 1000)).toBe(false);
  });

  it('setStandbyMode：关掉立即回 active；开启刷新活动时间重新计时', () => {
    const sleeping = enterStandby(createStandbyState('standby', 1000));
    const off = setStandbyMode(sleeping, 'off', 5000);
    expect(off).toMatchObject({ mode: 'off', phase: 'active', fallback: false, lastActivityAt: 5000 });
    const on = setStandbyMode(off, 'standby', 6000);
    expect(on).toMatchObject({ mode: 'standby', phase: 'active', lastActivityAt: 6000 });
    expect(shouldEnterStandby(on, 6500, 1000)).toBe(false);
    expect(shouldEnterStandby(on, 7000, 1000)).toBe(true);
  });
});
