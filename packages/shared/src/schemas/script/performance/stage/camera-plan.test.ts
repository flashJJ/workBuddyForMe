import { describe, expect, it } from 'vitest';
import {
  CAMERA_MAX_SWITCHES_PER_SCENE,
  CAMERA_MIN_DWELL_MS,
  CAMERA_VIEWS,
  CameraPlan,
  cameraPresetAfterMove,
} from './camera-plan';

describe('镜头预设与节流（M2 T2.3）', () => {
  it('五个预设都有视图参数，特写比全景更近', () => {
    expect(Object.keys(CAMERA_VIEWS)).toEqual([
      'wide',
      'medium',
      'close',
      'over-shoulder',
      'follow',
    ]);
    expect(CAMERA_VIEWS.close.zoom).toBeGreaterThan(CAMERA_VIEWS.wide.zoom);
    expect(CAMERA_VIEWS['over-shoulder'].focus).toBe('target');
    expect(CAMERA_VIEWS.follow.focus).toBe('follow');
  });

  it('最短停留 800ms：过密切换被拒绝', () => {
    const plan = new CameraPlan();
    expect(plan.request(0)).toEqual({ ok: true });
    expect(plan.request(400)).toEqual({ ok: false, reason: 'min-dwell' });
    expect(plan.request(CAMERA_MIN_DWELL_MS)).toEqual({ ok: true });
    expect(plan.count).toBe(2);
  });

  it('同一场最多 8 次，用尽后拒绝并可从剩余数读出', () => {
    const plan = new CameraPlan();
    for (let index = 0; index < CAMERA_MAX_SWITCHES_PER_SCENE; index += 1) {
      expect(plan.request(index * 1000)).toEqual({ ok: true });
    }
    expect(plan.remaining).toBe(0);
    expect(plan.request(99_000)).toEqual({ ok: false, reason: 'max-switches' });
  });

  it('reset 后可重新开始；follow 在走位后保持', () => {
    const plan = new CameraPlan();
    plan.request(0);
    plan.reset();
    expect(plan.count).toBe(0);
    expect(plan.request(0)).toEqual({ ok: true });
    expect(cameraPresetAfterMove('follow')).toBe('follow');
    expect(cameraPresetAfterMove('close')).toBe('close');
    expect(cameraPresetAfterMove(null)).toBeNull();
  });
});
