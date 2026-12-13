import { describe, expect, it, vi } from 'vitest';
import { VrmSeatSequence, type SeatSequencePose } from './vrm-seat-sequence';

function setup() {
  const stageMove = {
    moving: false,
    point: { x: 0, z: 0 },
    moveTo: vi.fn(),
    stop: vi.fn(),
  };
  const pose: SeatSequencePose = {
    stageMove: stageMove as never,
    setFacing: vi.fn(),
    facingTarget: 0,
    facingSettled: true,
  };
  const seats = {
    pin: vi.fn(() => true),
    inspect: vi.fn(() => ({
      target: {
        mode: 'chair' as const, source: 'prop' as const,
        seat: { x: 0.6, y: 0.45, z: 0 }, floorY: 0, yaw: -0.4,
      },
      propId: 'chair', reasons: [],
    })),
    debug: { weight: 0 },
    sitNow: vi.fn(() => ({ ok: true, reasons: [] })),
    clearSeatTarget: vi.fn(),
  };
  const vrm = { scene: { rotation: { y: 0 }, scale: { x: 1 } } };
  const sequence = new VrmSeatSequence(vrm as never, seats as never, pose);
  return { sequence, seats, pose, stageMove };
}

describe('VrmSeatSequence runtime takeover', () => {
  it('walks on start and halt stops the shared stage mover on cancel', () => {
    const { sequence, seats, stageMove } = setup();
    expect(sequence.sitAt('chair').ok).toBe(true);
    expect(seats.pin).toHaveBeenCalledWith('chair');
    expect(stageMove.moveTo).toHaveBeenCalledTimes(1);
    sequence.cancel('user-drag');
    expect(stageMove.stop).toHaveBeenCalledTimes(1);
    expect(sequence.debug.phase).toBe('idle');
    expect(sequence.debug.failure).toBe('user-drag');
  });

  it('abort invalidates the sequence without touching pose or seats', () => {
    const { sequence, seats, pose, stageMove } = setup();
    sequence.sitAt('chair');
    const inspectCalls: number = seats.inspect.mock.calls.length;
    const walkCalls: number = stageMove.moveTo.mock.calls.length;
    sequence.abort();
    sequence.update();
    sequence.cancel('late');
    expect(seats.inspect).toHaveBeenCalledTimes(inspectCalls);
    expect(stageMove.moveTo).toHaveBeenCalledTimes(walkCalls);
    expect(stageMove.stop).not.toHaveBeenCalled();
    expect(pose.setFacing).not.toHaveBeenCalled();
    expect(sequence.debug.phase).toBe('idle');
  });

  it('stand command clears the seat target exactly once and does not recurse', () => {
    const { sequence, seats, pose } = setup();
    sequence.sitAt('chair');
    // 走到座面范围内并对齐，进入 sitting
    seats.inspect.mockReturnValue({
      target: {
        mode: 'chair', source: 'prop', seat: { x: 0.05, y: 0.45, z: 0 }, floorY: 0, yaw: 0,
      },
      propId: 'chair', reasons: [],
    } as never);
    (pose as { facingSettled: boolean }).facingSettled = true;
    sequence.update(); // approach → align
    sequence.update(); // align → sitting，并执行 sit
    expect(seats.sitNow).toHaveBeenCalledWith('chair');
    sequence.cancel('touch');
    expect(seats.clearSeatTarget).toHaveBeenCalledTimes(1);
    sequence.cancel('touch-again');
    expect(seats.clearSeatTarget).toHaveBeenCalledTimes(1);
  });

  it('align timeout uses animation time, not wall time, at low fps', () => {
    const wall = vi.spyOn(performance, 'now');
    let wallMs = 0;
    wall.mockImplementation(() => wallMs);
    try {
      const { sequence, seats, pose } = setup();
      seats.inspect.mockReturnValue({
        target: {
          mode: 'chair', source: 'prop',
          seat: { x: 0.05, y: 0.45, z: 0 }, floorY: 0, yaw: 0,
        },
        propId: 'chair', reasons: [],
      } as never);
      (pose as { facingSettled: boolean }).facingSettled = false;
      sequence.sitAt('chair');
      wallMs += 1000;
      sequence.update(100); // approach → align

      for (let frame = 0; frame < 3; frame += 1) {
        wallMs += 1000;
        sequence.update(100);
      }
      expect(sequence.debug.phase).toBe('align');
      expect(sequence.debug.failure).toBeNull();

      (pose as { facingSettled: boolean }).facingSettled = true;
      wallMs += 1000;
      sequence.update(100);
      expect(sequence.debug.phase).toBe('sitting');
    } finally {
      wall.mockRestore();
    }
  });
});
