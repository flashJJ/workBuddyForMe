import { describe, expect, it } from 'vitest';
import {
  PCM_RING_MAX_BYTES,
  PcmRingBuffer,
  float32ToPcm16,
  pcm16ToFloat32,
} from './ring-buffer';

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

describe('v7.39 待机环形缓冲（候选 31）', () => {
  it('默认 6 秒/192000 字节；追加、totalBytes 单调、snapshotFrom 奇数偏移按偶数边界对齐', () => {
    expect(PCM_RING_MAX_BYTES).toBe(192_000);
    const ring = new PcmRingBuffer();
    ring.push(bytes(1, 2, 3, 4));
    ring.push(bytes(5, 6));
    expect(ring.totalBytes).toBe(6);
    expect(Array.from(ring.snapshotFrom())).toEqual([1, 2, 3, 4, 5, 6]);
    // 奇数起点 3 → 对齐到 4（PCM16 帧边界），返回绝对位置 4..5
    expect(Array.from(ring.snapshotFrom(3))).toEqual([5, 6]);
    // 偶数起点 2 → 原样对齐
    expect(Array.from(ring.snapshotFrom(2))).toEqual([3, 4, 5, 6]);
    // 越界钳制：超过末尾返回空；负数回到下限对齐
    expect(ring.snapshotFrom(99)).toEqual(new Uint8Array(0));
    expect(Array.from(ring.snapshotFrom(-5))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('超过上限只保留最近字节；snapshotFrom 按绝对位置对齐并钳制到保留区间', () => {
    const ring = new PcmRingBuffer({ maxBytes: 8, alignment: 2 });
    ring.push(bytes(1, 2, 3, 4, 5, 6));
    ring.push(bytes(7, 8, 9, 10, 11, 12));
    expect(ring.totalBytes).toBe(12);
    expect(ring.lowerBound).toBe(4);
    expect(Array.from(ring.snapshotFrom())).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    // 偏移 5 早于下限 4 但奇数 → 先钳制/对齐到 6
    expect(Array.from(ring.snapshotFrom(5))).toEqual([7, 8, 9, 10, 11, 12]);
    expect(Array.from(ring.snapshotFrom(10))).toEqual([11, 12]);
    ring.clear();
    expect(ring.totalBytes).toBe(0);
    expect(ring.snapshotFrom()).toEqual(new Uint8Array(0));
  });

  it('float32 ↔ PCM16 往返近似且钳制越界值', () => {
    const samples = Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]);
    const pcm = float32ToPcm16(samples);
    expect(pcm.byteLength).toBe(samples.length * 2);
    const back = pcm16ToFloat32(pcm);
    expect(back[0]).toBe(0);
    expect(back[1]).toBeCloseTo(0.5, 2);
    expect(back[2]).toBeCloseTo(-0.5, 2);
    expect(back[3]).toBeCloseTo(1, 2);
    expect(back[4]).toBeCloseTo(-1, 2);
    expect(back[5]).toBeLessThanOrEqual(1);
    expect(back[6]).toBeGreaterThanOrEqual(-1);
  });
});
