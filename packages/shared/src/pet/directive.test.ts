import { describe, expect, it } from 'vitest';
import { PET_DIRECTIVE_TIMEOUT_MS, directiveTimeoutMs } from './directive';

describe('v6.3 M2：指令超时估算', () => {
  it('单步 say 按显式时长 + 余量（与 M1 基线一致）', () => {
    expect(directiveTimeoutMs({ kind: 'say', text: '你好', durationMs: 15_000 })).toBe(20_000);
  });

  it('sequence 按时间轴总长 + 余量', () => {
    expect(
      directiveTimeoutMs({
        kind: 'sequence',
        items: [{ atMs: 0, directive: { kind: 'lighting', preset: 'warm' } }],
        totalMs: 4_000,
      }),
    ).toBe(9_000);
    expect(
      directiveTimeoutMs({
        kind: 'sequence',
        items: [{ atMs: 1_000, directive: { kind: 'say', text: '一句话' } }],
      }),
    ).toBe(7_000);
  });

  it('motion 无显式时长时按 2s 保守估算', () => {
    expect(directiveTimeoutMs({ kind: 'motion', id: 'motion.wave' })).toBe(7_000);
  });

  it('长 once VRMA 按 120s 上限留余量；loop 与普通 motion 保持原预算', () => {
    expect(directiveTimeoutMs({ kind: 'motion', id: 'vrma:long' })).toBe(125_000);
    expect(directiveTimeoutMs({ kind: 'motion', id: 'motion:long.vrma' })).toBe(125_000);
    expect(directiveTimeoutMs({ kind: 'motion', id: 'vrma:loop', loop: true })).toBe(7_000);
    expect(directiveTimeoutMs({ kind: 'motion', id: 'motion.wave' })).toBe(7_000);
    expect(directiveTimeoutMs({
      kind: 'sequence', totalMs: 2_000,
      items: [{ atMs: 0, directive: { kind: 'motion', id: 'vrma:long' } }],
    })).toBe(125_000);
  });

  it('显式 totalMs 不能截短 sit 的主进程等待预算', () => {
    expect(directiveTimeoutMs({
      kind: 'sequence',
      totalMs: 2_000,
      items: [{ atMs: 0, directive: { kind: 'prop', prop: 'chair', action: 'sit' } }],
    })).toBe(15_000);
  });

  it('sit 单步超时覆盖走近 + 入座等待，stand 按起身估算', () => {
    expect(directiveTimeoutMs({ kind: 'prop', prop: 'chair', action: 'sit' })).toBe(15_000);
    expect(directiveTimeoutMs({ kind: 'prop', prop: 'chair', action: 'stand' })).toBe(6_500);
  });

  it('场戏尚无运行时估算，沿用单步基线', () => {
    expect(directiveTimeoutMs({ kind: 'scene', sceneId: 'scene.tea' })).toBe(
      PET_DIRECTIVE_TIMEOUT_MS,
    );
  });
});
