import { describe, expect, it } from 'vitest';
import { SeatSequence, type SeatSequenceObservation } from './sequence';

const idle: SeatSequenceObservation = { gapM: 0.5, walking: false, facingSettled: false, seatWeight: 0 };

function observe(patch: Partial<SeatSequenceObservation>): SeatSequenceObservation {
  return { ...idle, ...patch };
}

describe('seat sequence', () => {
  it('runs approach → align → sitting → seated with one walk', () => {
    const seq = new SeatSequence();
    expect(seq.start(0)).toEqual([{ type: 'walk' }]);
    expect(seq.current).toBe('approach');

    expect(seq.update(100, observe({ walking: true }))).toEqual([]);
    expect(seq.update(200, observe({ gapM: 0.05 }))).toEqual([{ type: 'face' }]);
    expect(seq.current).toBe('align');
    expect(seq.walks).toBe(0);

    expect(seq.update(300, observe({ gapM: 0.05, facingSettled: false }))).toEqual([]);
    expect(seq.update(400, observe({ gapM: 0.05, facingSettled: true }))).toEqual([{ type: 'sit' }]);
    expect(seq.current).toBe('sitting');

    expect(seq.update(500, observe({ gapM: 0.05, seatWeight: 0.5 }))).toEqual([]);
    expect(seq.update(900, observe({ gapM: 0.05, seatWeight: 0.995 }))).toEqual([]);
    expect(seq.current).toBe('seated');
  });

  it('re-walks after arrival still leaves a gap and stops at the retry cap', () => {
    const seq = new SeatSequence();
    seq.start(0);
    expect(seq.update(100, observe({}))).toEqual([{ type: 'walk' }]);
    expect(seq.walks).toBe(1);
    expect(seq.update(200, observe({}))).toEqual([{ type: 'walk' }]);
    expect(seq.walks).toBe(2);
    expect(seq.update(300, observe({}))).toEqual([{ type: 'halt' }]);
    expect(seq.current).toBe('idle');
    expect(seq.failure).toBe('approach-out-of-reach');
  });

  it('fails when the walk never finishes or facing never settles', () => {
    const slow = new SeatSequence();
    slow.start(0);
    expect(slow.update(7000, observe({ walking: true }))).toEqual([{ type: 'halt' }]);
    expect(slow.failure).toBe('approach-timeout');

    const turning = new SeatSequence();
    turning.start(0);
    turning.update(100, observe({ gapM: 0.05 }));
    expect(turning.current).toBe('align');
    expect(turning.update(3000, observe({ gapM: 0.05, facingSettled: false }))).toEqual([{ type: 'halt' }]);
    expect(turning.failure).toBe('align-timeout');
  });

  it('re-walks when turning reveals a larger gap', () => {
    const seq = new SeatSequence();
    seq.start(0);
    seq.update(100, observe({ gapM: 0.05 }));
    expect(seq.update(200, observe({ gapM: 0.3, facingSettled: true }))).toEqual([{ type: 'walk' }]);
    expect(seq.current).toBe('approach');
    expect(seq.walks).toBe(1);
  });

  it('cancels an approach with halt and stands up from a seat', () => {
    const approach = new SeatSequence();
    approach.start(0);
    expect(approach.cancel(100, 'user')).toEqual([{ type: 'halt' }]);
    expect(approach.current).toBe('idle');
    expect(approach.failure).toBe('user');
    expect(approach.cancel(200, 'again')).toEqual([]);

    const seated = new SeatSequence();
    seated.start(0);
    seated.update(100, observe({ gapM: 0.05 }));
    seated.update(200, observe({ gapM: 0.05, facingSettled: true }));
    seated.update(300, observe({ gapM: 0.05, seatWeight: 1 }));
    expect(seated.current).toBe('seated');
    expect(seated.cancel(400, 'stand-up')).toEqual([{ type: 'stand' }]);
    expect(seated.current).toBe('standing');
    expect(seated.update(500, observe({ seatWeight: 0.4 }))).toEqual([]);
    expect(seated.update(900, observe({ seatWeight: 0 }))).toEqual([]);
    expect(seated.current).toBe('idle');
  });

  it('returns to standing when the runtime rejects the seat mid-sequence', () => {
    const seq = new SeatSequence();
    seq.start(0);
    seq.update(100, observe({ gapM: 0.05 }));
    seq.update(200, observe({ gapM: 0.05, facingSettled: true }));
    expect(seq.current).toBe('sitting');
    expect(seq.reject(300, 'seat-too-high-for-avatar')).toEqual([{ type: 'stand' }]);
    expect(seq.current).toBe('standing');
    expect(seq.failure).toBe('seat-too-high-for-avatar');
  });

  it('stands up after a seat timeout instead of hanging in a half pose', () => {
    const seq = new SeatSequence();
    seq.start(0);
    seq.update(100, observe({ gapM: 0.05 }));
    seq.update(200, observe({ gapM: 0.05, facingSettled: true }));
    expect(seq.update(3000, observe({ gapM: 0.05, seatWeight: 0.2 }))).toEqual([{ type: 'stand' }]);
    expect(seq.failure).toBe('sit-timeout');
  });

  it('is busy while active and reusable after completion', () => {
    const seq = new SeatSequence();
    seq.start(0);
    expect(seq.start(100)).toEqual([]);
    expect(seq.current).toBe('approach');
    seq.cancel(200, 'reset');
    expect(seq.start(300)).toEqual([{ type: 'walk' }]);
    expect(seq.failure).toBeNull();
  });

  it('ignores duplicate cancel while standing and abort leaves no follow-up work', () => {
    const seq = new SeatSequence();
    seq.start(0);
    seq.update(100, observe({ gapM: 0.05 }));
    seq.update(200, observe({ gapM: 0.05, facingSettled: true }));
    seq.update(300, observe({ gapM: 0.05, seatWeight: 1 }));
    expect(seq.cancel(400, 'drag')).toEqual([{ type: 'stand' }]);
    expect(seq.cancel(450, 'drag-again')).toEqual([]);
    expect(seq.current).toBe('standing');
    seq.abort();
    expect(seq.current).toBe('idle');
    expect(seq.active).toBe(false);
    expect(seq.update(500, observe({ seatWeight: 0 }))).toEqual([]);
  });
});
