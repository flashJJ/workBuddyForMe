import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { VrmSeatControls } from './vrm-seat-controls';

function setup() {
  const scene = new THREE.Object3D();
  const object = new THREE.Object3D();
  const vrm = { scene } as never;
  const setSeatTarget = vi.fn(() => null as string | null);
  const stageMove = {
    moving: false,
    point: { x: 0, z: 0 },
    moveTo: vi.fn(),
    stop: vi.fn(),
  };
  const pose = {
    setSeatTarget,
    seatDebug: {
      weight: 1,
      rig: { hipLocalY: 0.9, ankleLocalY: 0.08, legLengthM: 0.82, forwardZ: 1 },
    },
    stageMove,
    setFacing: vi.fn(),
    facingTarget: 0,
    facingSettled: true,
  };
  const props = {
    seatProp: vi.fn(() => ({ id: 'chair-a', object })),
    seatSpec: vi.fn(() => ({ seat: { height: 0.45 } })),
    pinSeat: vi.fn(() => true),
  };
  const controls = new VrmSeatControls(vrm, props, pose as never);
  return { controls, setSeatTarget, stageMove };
}

describe('VrmSeatControls revision ownership', () => {
  it('旧 revision 不能 standUp 新 sequence；当前 revision 可以清理', () => {
    const { controls, stageMove } = setup();
    expect(controls.sitAt('chair-a').ok).toBe(true);
    const oldRevision = Number((controls.debug.sequence as { revision?: unknown }).revision);
    controls.standUp();
    expect(controls.sitAt('chair-a').ok).toBe(true);
    stageMove.stop.mockClear();

    expect(controls.standUpIfRevision(oldRevision)).toBe(false);
    expect(stageMove.stop).not.toHaveBeenCalled();
    const currentRevision = Number((controls.debug.sequence as { revision?: unknown }).revision);
    expect(controls.standUpIfRevision(currentRevision)).toBe(true);
    expect(stageMove.stop).toHaveBeenCalledTimes(1);
  });
});

describe('VrmSeatControls prop release', () => {
  it('直接入座的椅子被移除时清除坐姿目标', () => {
    const { controls, setSeatTarget } = setup();
    expect(controls.sitOnProp('chair-a').ok).toBe(true);
    setSeatTarget.mockClear();
    controls.onPropReleased('chair-a');
    expect(setSeatTarget).toHaveBeenCalledWith(null);
  });

  it('走近中的椅子被移除时停下走位并结束序列', () => {
    const { controls, stageMove } = setup();
    expect(controls.sitAt('chair-a').ok).toBe(true);
    expect(controls.debug.sequence).toMatchObject({ phase: 'approach', propId: 'chair-a' });
    controls.onPropReleased('chair-a');
    expect(stageMove.stop).toHaveBeenCalledTimes(1);
    expect(controls.debug.sequence).toMatchObject({ phase: 'idle', failure: 'seat-removed' });
  });

  it('座高/腿长不合法时在起步前拒绝，不移动也不钉椅子', () => {
    const { controls, stageMove } = setup();
    const props = (controls as unknown as { props: { seatSpec: ReturnType<typeof vi.fn> } }).props;
    props.seatSpec.mockReturnValue({ seat: { height: 1.05 } });
    const result = controls.sitAt('chair-a');
    expect(result).toMatchObject({ ok: false, reasons: ['seat-height-out-of-range'] });
    expect(stageMove.moveTo).not.toHaveBeenCalled();
    expect(controls.debug.sequence).toMatchObject({ phase: 'idle' });
  });

  it('其他椅子被移除不会影响当前座椅', () => {
    const { controls, setSeatTarget } = setup();
    controls.sitOnProp('chair-a');
    setSeatTarget.mockClear();
    controls.onPropReleased('chair-b');
    expect(setSeatTarget).not.toHaveBeenCalled();
  });
});
