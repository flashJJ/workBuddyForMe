import { describe, expect, it } from 'vitest';
import type { Beat, Cue, Scene } from '@wbfm/shared/schemas';
import { planPetScene } from './scene-plan';

function scene(beats: Beat[], cast?: string[]): Scene {
  return {
    id: 'test.scene',
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    ...(cast ? { cast } : {}),
    beats,
  };
}

const at = (ms: number, cue: Cue): Beat => ({ at: ms, cue });

describe('v6.4 M4：场戏 cue → 指令', () => {
  it('motion / pose / expression / camera 逐条映射', () => {
    const plan = planPetScene(
      scene([
        at(0, { kind: 'motion', motion: 'wave', loop: false, fadeMs: 200 }),
        at(100, { kind: 'pose', preset: 'sit' }),
        at(200, { kind: 'expression', tag: 'joy', holdMs: 800 }),
        at(300, { kind: 'camera', preset: 'close', target: 'actor:x', durationMs: 600 }),
      ]),
    );
    expect(plan.steps.map((step) => step.directive.kind)).toEqual([
      'motion',
      'pose',
      'expression',
      'camera',
    ]);
    expect(plan.steps[0]!.directive).toEqual({
      kind: 'motion',
      id: 'wave',
      loop: false,
      fadeMs: 200,
    });
    expect(plan.skipped).toEqual({ kinds: [], actors: [] });
  });

  it('line 通过台词池 + 翻译变成 say；缺翻译则记录跳过', () => {
    const translated = planPetScene(scene([at(0, { kind: 'line', pool: 'head-tap', ms: 2500 })]), {
      translate: () => '你好呀',
      random: () => 0,
    });
    expect(translated.steps[0]!.directive).toEqual({
      kind: 'say',
      text: '你好呀',
      durationMs: 2500,
    });

    const untranslated = planPetScene(scene([at(0, { kind: 'line', pool: 'head-tap' })]));
    expect(untranslated.steps).toHaveLength(0);
    expect(untranslated.skipped.kinds).toEqual(['line']);
  });

  it('speak 优先显式文本，无需翻译', () => {
    const plan = planPetScene(scene([at(0, { kind: 'speak', text: '晚上好' })]));
    expect(plan.steps[0]!.directive).toEqual({
      kind: 'say',
      text: '晚上好',
      durationMs: undefined,
    });
  });

  it('多席只执行 cast[0] 或缺省 actor 的 cue，其余记录 actors', () => {
    const plan = planPetScene(
      scene(
        [
          at(0, { kind: 'motion', motion: 'wave', actor: 'a' }),
          at(100, { kind: 'motion', motion: 'nod', actor: 'b' }),
          at(200, { kind: 'pose', preset: 'sit' }),
        ],
        ['a', 'b'],
      ),
    );
    expect(plan.steps).toHaveLength(2);
    expect(plan.skipped.actors).toEqual(['b']);
  });

  it('prop：hold→attach；give 跳过；place 保留槽位', () => {
    const plan = planPetScene(
      scene([
        at(0, { kind: 'prop', prop: 'cup', action: 'hold' }),
        at(100, { kind: 'prop', prop: 'cup', action: 'give', target: 'actor:b' }),
        at(200, { kind: 'prop', prop: 'cup', action: 'place', slot: 'table' }),
      ]),
    );
    expect(plan.steps.map((step) => step.directive)).toEqual([
      { kind: 'prop', prop: 'cup', action: 'attach', slot: undefined, position: undefined },
      { kind: 'prop', prop: 'cup', action: 'place', slot: 'table', position: undefined },
    ]);
    expect(plan.skipped.kinds).toEqual(['prop']);
  });

  it('move：to 优先；legacy center 映射槽位；random 跳过；actor facing 忽略', () => {
    const plan = planPetScene(
      scene([
        at(0, { kind: 'move', to: { slot: 'left' }, facing: { actor: 'b' }, durationMs: 1200 }),
        at(100, { kind: 'move', target: 'center' }),
        at(200, { kind: 'move', target: 'random' }),
      ]),
    );
    expect(plan.steps.map((step) => step.directive)).toEqual([
      { kind: 'move', to: { slot: 'left' }, facing: undefined, durationMs: 1200 },
      { kind: 'move', to: { slot: 'center' }, facing: undefined, durationMs: undefined },
    ]);
    expect(plan.skipped.kinds).toEqual(['move']);
  });

  it('sequence 按 step.at 展开 motion/pose，gesture 记录跳过', () => {
    const plan = planPetScene(
      scene([
        at(
          500,
          {
            kind: 'sequence',
            totalMs: 2000,
            steps: [
              { at: 0, motion: 'wave' },
              { at: 400, pose: 'sit' },
              { at: 800, gesture: 'nod' },
            ],
          },
        ),
      ]),
    );
    expect(plan.steps.map((step) => [step.atMs, step.directive.kind])).toEqual([
      [500, 'motion'],
      [900, 'pose'],
    ]);
    expect(plan.skipped.kinds).toEqual(['gesture']);
  });

  it('不支持的 cue 记录 kinds，wait 只占时间轴', () => {
    const plan = planPetScene(
      scene([
        at(0, { kind: 'look', target: 'camera' }),
        at(100, { kind: 'gesture', gesture: 'nod' }),
        at(200, { kind: 'behavior', behavior: 'breathe' }),
        at(300, { kind: 'sound', sound: 'ding' }),
        at(400, { kind: 'wait', ms: 500 }),
        at(900, {
          kind: 'branch',
          if: { kind: 'always' } as never,
          then: [{ kind: 'motion', motion: 'wave' }],
        }),
      ]),
    );
    expect(plan.steps).toHaveLength(0);
    expect(plan.skipped.kinds).toEqual(['look', 'gesture', 'behavior', 'sound', 'branch']);
  });

  it('behavior cue 映射到可执行的 motion/pose，未映射行为保持 skipped', () => {
    const plan = planPetScene(
      scene([
        at(0, { kind: 'behavior', behavior: 'behavior.bow' }),
        at(100, { kind: 'behavior', behavior: 'behavior.hands-on-hips' }),
        at(200, { kind: 'behavior', behavior: 'behavior.work-focus' }),
        at(300, { kind: 'behavior', behavior: 'behavior.idle' }),
        at(400, { kind: 'behavior', behavior: 'behavior.face-away' }),
        at(500, {
          kind: 'sequence',
          totalMs: 600,
          steps: [{ at: 100, behavior: 'behavior.eat-rice' }],
        }),
      ]),
    );
    expect(plan.steps.map((step) => step.directive)).toEqual([
      { kind: 'motion', id: 'motion.bow' },
      { kind: 'pose', id: 'pose.hands-on-hips' },
      { kind: 'pose', id: 'pose.desk-type' },
      { kind: 'pose', id: 'pose.arms-hang' },
      { kind: 'pose', id: 'pose.eat-cycle' },
    ]);
    expect(plan.steps.map((step) => step.atMs)).toEqual([0, 100, 200, 300, 600]);
    expect(plan.skipped.kinds).toEqual(['behavior']);
  });
});
