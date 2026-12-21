import { describe, expect, it } from 'vitest';
import {
  DIRECTOR_TAIL_MS,
  appendStep,
  buildTimeline,
  formatProgramCard,
  moveStep,
  removeStep,
  replaceStep,
  type DirectorStep,
} from './timeline';

function step(id: string, directive: DirectorStep['directive']): DirectorStep {
  return { id, directive };
}

describe('v6.3 M3b：导演台时间轴', () => {
  it('按动作估算累积 atMs，并在末尾留收尾时间', () => {
    const steps = [
      step('a', { kind: 'move', to: { slot: 'center' } }),
      step('b', { kind: 'say', text: '来了', durationMs: 2_000 }),
      step('c', { kind: 'expression', tag: 'joy', holdMs: 1_000 }),
    ];
    const built = buildTimeline(steps);
    expect(built.items.map((item) => item.atMs)).toEqual([0, 1_200, 3_200]);
    expect(built.totalMs).toBe(3_200 + 1_000 + DIRECTOR_TAIL_MS);
    expect(built.overflow).toBe(false);
  });

  it('超过 120s 或超过 40 步时标记 overflow 并截断尾部', () => {
    const longSay = (index: number) =>
      step(`s${index}`, { kind: 'say', text: '很长的一句台词', durationMs: 30_000 });
    const overTime = buildTimeline([longSay(0), longSay(1), longSay(2), longSay(3), longSay(4)]);
    expect(overTime.overflow).toBe(true);
    expect(overTime.reason).toContain('120s');
    expect(overTime.totalMs).toBeLessThanOrEqual(120_000);

    const tooMany = Array.from({ length: 41 }, (_, index) =>
      step(`e${index}`, { kind: 'expression', tag: 'joy', holdMs: 500 }),
    );
    expect(buildTimeline(tooMany).reason).toContain('40 步');
  });

  it('增删移动替换', () => {
    const base = [step('a', { kind: 'expression', tag: 'joy' }), step('b', { kind: 'pose', id: 'bow' })];
    expect(appendStep(base, step('c', { kind: 'motion', id: 'wave' }))).toHaveLength(3);
    expect(removeStep(base, 'a').map((item) => item.id)).toEqual(['b']);
    expect(moveStep(base, 'b', -1).map((item) => item.id)).toEqual(['b', 'a']);
    expect(moveStep(base, 'a', -1)).toEqual(base);
    expect(
      replaceStep(base, 'b', { kind: 'pose', id: 'think' })[1]!.directive,
    ).toEqual({ kind: 'pose', id: 'think' });
  });

  it('分享卡包含标题与逐步摘要', () => {
    const text = formatProgramCard('  端茶  ', [
      step('a', { kind: 'move', to: { slot: 'center' }, facing: 'camera' }),
      step('b', { kind: 'say', text: '你的茶' }),
    ]);
    expect(text).toBe(
      ['【她的小节目】端茶', '0.0s  走位 center · 看镜头', '1.2s  说「你的茶」'].join('\n'),
    );
  });
});
