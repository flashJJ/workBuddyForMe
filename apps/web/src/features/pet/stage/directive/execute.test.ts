import { describe, expect, it, vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetPerformanceAction,
} from '@wbfm/shared/schemas';
import { executePetDirective, sayDurationMs, type PetDirectiveController, type PetDirectiveEnv } from './execute';
import type { PetStagePropPlacement } from './prop-plan';

function action(input: unknown): PetPerformanceAction {
  return petPerformanceCommandSchema.parse(input) as PetPerformanceAction;
}

function setup() {
  const flashExpression = vi.fn();
  const playScriptMotion = vi.fn(() => true);
  const playPose = vi.fn(() => true);
  const attachProp = vi.fn(async () => true);
  const showProp = vi.fn(async () => true);
  const useProp = vi.fn(() => true);
  const syncStageProps = vi.fn();
  const moveStageTo = vi.fn();
  const setStageFacing = vi.fn();
  const showLine = vi.fn();
  const setCameraPreset = vi.fn();
  const setLightingPreset = vi.fn();
  let plan: readonly PetStagePropPlacement[] = [];
  const commit = vi.fn((next: readonly PetStagePropPlacement[]) => {
    plan = next;
  });
  const propPlan = { get: () => plan, commit };
  const env: PetDirectiveEnv = {
    controller: {
      flashExpression,
      playScriptMotion,
      playPose,
      attachProp,
      showProp,
      useProp,
      syncStageProps,
      moveStageTo,
      setStageFacing,
      stageMove: { x: 0, z: 0 },
    },
    showLine,
    stage: { setCameraPreset, setLightingPreset },
    propPlan,
  };
  return {
    flashExpression,
    playScriptMotion,
    playPose,
    attachProp,
    showProp,
    useProp,
    syncStageProps,
    moveStageTo,
    setStageFacing,
    showLine,
    setCameraPreset,
    setLightingPreset,
    commit,
    env,
  };
}

describe('v6.3 M1：单步指令执行', () => {
  it('sit/stand 走座椅通道，不要求手持道具计划，也不调用 attach/show', async () => {
    const state = { phase: 'seated', weight: 1 };
    const sitAtProp = vi.fn((id: string) => {
      state.phase = 'seated';
      return { ok: true, reasons: [] };
    });
    const standUp = vi.fn(() => {
      state.phase = 'idle';
      state.weight = 0;
    });
    const { env, attachProp, showProp } = setup();
    env.controller = {
      sitAtProp,
      standUp,
      seatDebug: {
        get weight() { return state.weight; },
        get sequence() { return { phase: state.phase, failure: null }; },
      },
    } satisfies PetDirectiveController;
    await expect(executePetDirective(action({ kind: 'prop', prop: 'chair', action: 'sit' }), env))
      .resolves.toEqual({ ok: true });
    expect(sitAtProp).toHaveBeenCalledWith('chair');
    await expect(executePetDirective(action({ kind: 'prop', prop: 'chair', action: 'stand' }), env))
      .resolves.toEqual({ ok: true });
    expect(standUp).toHaveBeenCalledTimes(1);
    expect(attachProp).not.toHaveBeenCalled();
    expect(showProp).not.toHaveBeenCalled();
  });


  it('say：气泡按时长上屏，附带表情闪一下', async () => {
    const { env, showLine, flashExpression } = setup();
    const outcome = await executePetDirective(
      action({ kind: 'say', text: '你好呀', expression: 'joy' }),
      env,
    );
    expect(outcome).toEqual({ ok: true });
    expect(showLine).toHaveBeenCalledWith('你好呀', 1_000);
    expect(flashExpression).toHaveBeenCalledWith('joy', 1_000, 2);
    expect(sayDurationMs('字'.repeat(120))).toBe(14_400);
  });

  it('expression：强度映射 1/2/3，holdMs 缺省 1200', async () => {
    const { env, flashExpression } = setup();
    expect(
      await executePetDirective(action({ kind: 'expression', tag: 'joy', intensity: 0.2 }), env),
    ).toEqual({ ok: true });
    expect(flashExpression).toHaveBeenLastCalledWith('joy', 1_200, 1);
    await executePetDirective(action({ kind: 'expression', tag: 'sadness', intensity: 0.6 }), env);
    expect(flashExpression).toHaveBeenLastCalledWith('sadness', 1_200, 2);
    await executePetDirective(action({ kind: 'expression', tag: 'surprise', intensity: 0.9 }), env);
    expect(flashExpression).toHaveBeenLastCalledWith('surprise', 1_200, 3);
  });

  it('motion / pose：透传参数，播放失败回 unsupported_avatar', async () => {
    const { env, playScriptMotion, playPose } = setup();
    expect(
      await executePetDirective(
        action({ kind: 'motion', id: 'motion.wave', loop: true, fadeMs: 200 }),
        env,
      ),
    ).toEqual({ ok: true });
    expect(playScriptMotion).toHaveBeenCalledWith('motion.wave', { loop: true, fadeMs: 200 });

    expect(await executePetDirective(action({ kind: 'pose', id: 'pose.bow' }), env)).toEqual({
      ok: true,
    });
    expect(playPose).toHaveBeenCalledWith('pose.bow', 2_400);

    playScriptMotion.mockReturnValueOnce(false);
    expect(
      await executePetDirective(action({ kind: 'motion', id: 'motion.wave' }), env),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
  });

  it('形象不支持时回 unsupported_avatar，舞台指令明确拒绝', async () => {
    const showLine = vi.fn();
    const bare = { controller: null, showLine };
    expect(
      await executePetDirective(action({ kind: 'motion', id: 'motion.wave' }), bare),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
    expect(await executePetDirective(action({ kind: 'pose', id: 'pose.bow' }), bare)).toMatchObject(
      { ok: false, reason: 'unsupported_avatar' },
    );
    expect(
      await executePetDirective(action({ kind: 'lighting', preset: 'warm' }), bare),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
    expect(
      await executePetDirective(action({ kind: 'camera', preset: 'close' }), bare),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
    expect(
      await executePetDirective(
        action({ kind: 'move', to: { slot: 'right' } }),
        { controller: { flashExpression: vi.fn() }, showLine },
      ),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
  });
});

describe('v6.3 M2：道具与舞台执行', () => {
  it('prop attach：挂到手并从落点计划移除同 id', async () => {
    const { env, attachProp, commit } = setup();
    expect(
      await executePetDirective(action({ kind: 'prop', prop: 'teacup', action: 'attach' }), env),
    ).toEqual({ ok: true });
    expect(attachProp).toHaveBeenCalledWith('teacup', true);
    expect(commit).toHaveBeenCalledWith([]);
  });

  it('prop place：先放手，杯子落到桌面（默认承托件 table）', async () => {
    const { env, attachProp, commit } = setup();
    expect(
      await executePetDirective(action({ kind: 'prop', prop: 'teacup', action: 'place' }), env),
    ).toEqual({ ok: true });
    expect(attachProp).toHaveBeenCalledWith('teacup', false);
    const plan = commit.mock.calls.at(-1)?.[0] as PetStagePropPlacement[];
    const table = plan.find((item) => item.id === 'table');
    const cup = plan.find((item) => item.id === 'teacup');
    expect(table).toBeTruthy();
    expect(cup).toMatchObject({ base: 'table', z: 0.21 });
    expect(cup?.x).toBeCloseTo(0.41);
    expect(cup?.y).toBeCloseTo(0.26);
  });

  it('prop place：显式槽位优先；未知槽位回 unknown_capability', async () => {
    const { env, commit } = setup();
    await executePetDirective(
      action({ kind: 'prop', prop: 'teacup', action: 'place', slot: 'left' }),
      env,
    );
    const plan = commit.mock.calls.at(-1)?.[0] as PetStagePropPlacement[];
    const cup = plan.find((item) => item.id === 'teacup');
    expect(cup?.z).toBe(0);
    expect(cup?.x).toBeCloseTo(-0.32);

    expect(
      await executePetDirective(
        action({ kind: 'prop', prop: 'teacup', action: 'place', slot: 'nowhere' }),
        env,
      ),
    ).toMatchObject({ ok: false, reason: 'unknown_capability' });
  });

  it('prop show/hide：承托件连带移除', async () => {
    const { env, commit, showProp } = setup();
    await executePetDirective(action({ kind: 'prop', prop: 'table', action: 'show' }), env);
    await executePetDirective(action({ kind: 'prop', prop: 'teacup', action: 'place' }), env);
    expect(commit.mock.calls.at(-1)?.[0]).toHaveLength(2);

    await executePetDirective(action({ kind: 'prop', prop: 'table', action: 'hide' }), env);
    expect(showProp).toHaveBeenCalledWith('table', false);
    expect(commit.mock.calls.at(-1)?.[0]).toHaveLength(0);
  });

  it('prop use：未挂载先挂载，再无动画回 unsupported_avatar', async () => {
    const { env, attachProp, useProp } = setup();
    expect(
      await executePetDirective(action({ kind: 'prop', prop: 'teacup', action: 'use' }), env),
    ).toEqual({ ok: true });
    expect(attachProp).toHaveBeenCalledWith('teacup', true);
    expect(useProp).toHaveBeenCalledWith('teacup');

    useProp.mockReturnValueOnce(false);
    expect(
      await executePetDirective(action({ kind: 'prop', prop: 'teacup', action: 'use' }), env),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
  });

  it('未知道具回 unknown_capability', async () => {
    const { env } = setup();
    expect(
      await executePetDirective(action({ kind: 'prop', prop: 'nope', action: 'show' }), env),
    ).toMatchObject({ ok: false, reason: 'unknown_capability' });
  });

  it('move：槽位走位 + 面向镜头；越界拒绝，合法坐标夹进单窗', async () => {
    const { env, moveStageTo, setStageFacing } = setup();
    expect(
      await executePetDirective(
        action({ kind: 'move', to: { slot: 'right' }, facing: 'camera' }),
        env,
      ),
    ).toEqual({ ok: true });
    expect(moveStageTo).toHaveBeenCalledWith({ x: 0.32, z: 0 }, { durationMs: undefined });
    expect(setStageFacing).toHaveBeenCalledWith(0);

    // 舞台内合法（±2.4/±1.2），但单窗可视更窄：夹到 ±0.5/±0.25
    await executePetDirective(action({ kind: 'move', to: { x: 1.2, z: 0.5 } }), env);
    expect(moveStageTo).toHaveBeenLastCalledWith({ x: 0.5, z: 0.25 }, { durationMs: undefined });

    expect(
      await executePetDirective(action({ kind: 'move', to: { x: 4, z: 0 } }), env),
    ).toMatchObject({ ok: false, reason: 'unsupported_avatar' });
    expect(
      await executePetDirective(action({ kind: 'move', to: { slot: 'nowhere' } }), env),
    ).toMatchObject({ ok: false, reason: 'unknown_capability' });
  });

  it('camera / lighting：下发 preset', async () => {
    const { env, setCameraPreset, setLightingPreset } = setup();
    expect(
      await executePetDirective(action({ kind: 'camera', preset: 'close' }), env),
    ).toEqual({ ok: true });
    expect(setCameraPreset).toHaveBeenCalledWith('close');
    expect(
      await executePetDirective(action({ kind: 'lighting', preset: 'warm' }), env),
    ).toEqual({ ok: true });
    expect(setLightingPreset).toHaveBeenCalledWith('warm');
  });
});
