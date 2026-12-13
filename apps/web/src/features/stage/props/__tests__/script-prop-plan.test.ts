import { describe, expect, it } from 'vitest';
import type { PropCue } from '@wbfm/shared/schemas';
import { PROPS } from '@/features/avatar';
import { buildScriptCast } from '../../script/script-cast';
import {
  localizeStageProps,
  pickStagePropOwner,
  planPropCue,
  type StagePropPlanItem,
} from '../script-prop-plan';

const cast = buildScriptCast(['actor:xuetuan', 'actor:rankaluli', 'actor:feibi']);

function cue(partial: Omit<PropCue, 'kind'>): PropCue {
  return { kind: 'prop', ...partial };
}

function run(cues: PropCue[], start: readonly StagePropPlanItem[] = []) {
  let stage = start;
  let ops: ReturnType<typeof planPropCue>['ops'] = [];
  for (const item of cues) {
    const plan = planPropCue(item, cast, stage);
    stage = plan.stage;
    ops = plan.ops;
  }
  return { stage, ops };
}

describe('v6.2 M3：道具 cue → 共享舞台计划', () => {
  it('场景道具只进共享计划，不再派给单席', () => {
    const plan = planPropCue(cue({ prop: 'table', action: 'show' }), cast, []);
    expect(plan.ops).toEqual([]);
    expect(plan.stage).toHaveLength(1);
    expect(plan.stage[0]).toMatchObject({
      id: 'table',
      x: PROPS.table!.position![0],
      z: PROPS.table!.position![2],
      scale: PROPS.table!.scale,
    });
  });

  it('place 把手持件落到承托件台面，并让该席卸下手持件', () => {
    const { stage, ops } = run([
      cue({ prop: 'table', action: 'show' }),
      cue({ prop: 'teacup', action: 'hold', actor: 'actor:xuetuan', pair: { base: 'table', on: 'teacup' } }),
      cue({ prop: 'teacup', action: 'place', actor: 'actor:xuetuan', pair: { base: 'table', on: 'teacup' } }),
    ]);
    expect(ops).toEqual([{ slot: 'center', cue: { action: 'detach', prop: 'teacup' } }]);
    const cup = stage.find((item) => item.id === 'teacup');
    expect(cup?.base).toBe('table');
    expect(cup?.x).toBeCloseTo(0.34 + PROPS.teacup!.placeOffset![0], 5);
    expect(cup?.y).toBeCloseTo(PROPS.table!.topY! + PROPS.teacup!.restY!, 5);
    expect(cup?.z).toBeCloseTo(0.18 + PROPS.teacup!.placeOffset![1], 5);
  });

  it('give 从桌面收回，落到接收者手里', () => {
    const { stage, ops } = run([
      cue({ prop: 'table', action: 'show' }),
      cue({ prop: 'teacup', action: 'place', actor: 'actor:xuetuan', pair: { base: 'table', on: 'teacup' } }),
      cue({ prop: 'teacup', action: 'give', actor: 'actor:xuetuan', target: 'actor:rankaluli' }),
    ]);
    expect(stage.map((item) => item.id)).toEqual(['table']);
    expect(ops.map((op) => op.cue.action)).toEqual(['detach', 'attach']);
  });

  it('place 显式 position/slot 时优先使用', () => {
    const byPosition = planPropCue(
      cue({ prop: 'teacup', action: 'place', actor: 'actor:xuetuan', position: { x: -0.5, z: 0.3 } }),
      cast,
      [],
    );
    expect(byPosition.stage[0]).toMatchObject({ x: -0.5, z: 0.3, y: PROPS.teacup!.restY });

    const bySlot = planPropCue(
      cue({ prop: 'bowl', action: 'place', actor: 'actor:xuetuan', slot: 'right' }),
      cast,
      [],
    );
    expect(bySlot.stage[0]?.x).toBeCloseTo(1.2);
  });

  it('座椅 show/sit 不进共享计划；hide 广播到各席以清理本地实例', () => {
    const show = planPropCue(cue({ prop: 'chair', action: 'show', actor: 'actor:xuetuan' }), cast, []);
    expect(show.stage).toEqual([]);
    expect(show.ops).toEqual([
      { slot: 'center', cue: { action: 'show', prop: 'chair', seat: true } },
    ]);
    const sit = planPropCue(cue({ prop: 'chair', action: 'sit', actor: 'actor:xuetuan' }), cast, []);
    expect(sit.stage).toEqual([]);
    expect(sit.ops).toEqual([
      { slot: 'center', cue: { action: 'sit', prop: 'chair', seat: true } },
    ]);
    const hide = planPropCue(cue({ prop: 'chair', action: 'hide' }), cast, []);
    expect(hide.ops.map((op) => op.slot)).toEqual(['left', 'center', 'right']);
    expect(hide.ops.every((op) => op.cue.action === 'hide' && op.cue.seat === true)).toBe(true);

    const shown = planPropCue(cue({ prop: 'chair', action: 'show', actor: 'actor:xuetuan' }), cast, []);
    const sat = planPropCue(cue({ prop: 'chair', action: 'sit', actor: 'actor:xuetuan' }), cast, shown.stage);
    expect(shown.stage).toEqual([]);
    expect(sat.stage).toBe(shown.stage);
    expect(sat.ops[0]?.cue).toMatchObject({ action: 'sit', seat: true });

    const use = planPropCue(cue({ prop: 'chair', action: 'use', actor: 'actor:xuetuan' }), cast, []);
    expect(use.ops).toEqual([]);
    expect(use.stage).toEqual([]);
  });

  it('收起承托件时连同桌上的道具一起移除', () => {
    const { stage } = run([
      cue({ prop: 'table', action: 'show' }),
      cue({ prop: 'teacup', action: 'place', actor: 'actor:xuetuan', pair: { base: 'table', on: 'teacup' } }),
      cue({ prop: 'table', action: 'hide', actor: 'actor:xuetuan' }),
    ]);
    expect(stage).toEqual([]);
  });
});

describe('v6.2 M3：共享道具渲染席位', () => {
  it('优先中槽 VRM；中槽是 Live2D 时退到右/左', () => {
    expect(
      pickStagePropOwner([
        { slot: 'left', avatarModelId: 'vrm:xuetuan' },
        { slot: 'center', avatarModelId: 'vrm:rankaluli' },
      ]),
    ).toBe('center');
    expect(
      pickStagePropOwner([
        { slot: 'left', avatarModelId: 'vrm:xuetuan' },
        { slot: 'center', avatarModelId: 'live2d:haru' },
      ]),
    ).toBe('left');
    expect(pickStagePropOwner([{ slot: 'center', avatarModelId: 'live2d:haru' }])).toBeNull();
  });

  it('换算到席位本地坐标', () => {
    const items = [{ id: 'table', x: 0.34, y: 0, z: 0.18, rotationY: 0, scale: 1 }];
    expect(localizeStageProps(items, 'center')[0]?.x).toBeCloseTo(0.34);
    expect(localizeStageProps(items, 'left')[0]?.x).toBeCloseTo(0.34 + 1.2);
    expect(localizeStageProps(items, null)[0]?.x).toBeCloseTo(0.34);
    // move cue 后按 owner 当前站位换算：桌/杯留在舞台原位，不跟着人走
    expect(localizeStageProps(items, 'left', 0.7)[0]?.x).toBeCloseTo(0.34 - 0.7);
  });
});
