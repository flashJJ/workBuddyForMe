import { describe, expect, it } from 'vitest';
import {
  CAMERA_RIG_VIEWS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  STAGE_LIGHTING_RIGS,
  STAGE_SLOT_POINTS,
  findMissingCapabilities,
  petCapabilityManifestSchema,
  petPerformanceCommandSchema,
} from '@wbfm/shared/schemas';
import { MOTIONS, POSES } from '@wbfm/motion';
import { BUILT_IN_SCENES } from '../../avatar/script/scenes';
import { PROPS } from '../../avatar/vrm/props/prop-manifest';
import { planPetScene } from '../stage/directive/scene';
import { getPetCapabilityManifest, isPetPlayableScene, scenePropIds } from './manifest';

const manifest = getPetCapabilityManifest();
const PLAYABLE_SCENES = BUILT_IN_SCENES.filter(isPetPlayableScene);

describe('v6.3 M0：清单与运行时注册表一致', () => {
  it('清单通过 schema，带版本号与内容指纹', () => {
    expect(petCapabilityManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.version).toBe(1);
    expect(manifest.digest).toMatch(/^[0-9a-f]{8}$/);
  });

  it('动作/姿势/道具/场戏与注册表集合相等', () => {
    expect(manifest.motions.map((motion) => motion.id)).toEqual(MOTIONS.map((motion) => motion.id));
    expect(manifest.poses).toEqual(POSES.map((pose) => pose.id));
    expect(manifest.props.map((prop) => prop.id)).toEqual(Object.keys(PROPS));
    expect(manifest.scenes.map((scene) => scene.id)).toEqual(PLAYABLE_SCENES.map((scene) => scene.id));
  });

  it('M4：清单内场戏都能 plan 出步骤、能力齐全且不超过 sequence 时长上限', () => {
    for (const entry of manifest.scenes) {
      const scene = BUILT_IN_SCENES.find((item) => item.id === entry.id);
      expect(scene, entry.id).toBeTruthy();
      const plan = planPetScene(scene!, { translate: () => '测试台词', random: () => 0 });
      expect(plan.steps.length, entry.id).toBeGreaterThan(0);
      expect(plan.durationMs, entry.id).toBeLessThanOrEqual(PET_PERFORMANCE_MAX_SEQUENCE_MS);
      expect(
        findMissingCapabilities({ kind: 'sequence', items: plan.steps }, manifest),
        entry.id,
      ).toEqual([]);
    }
  });

  it('行为映射：含 behavior cue 的日常场戏进入静态清单', () => {
    const ids = manifest.scenes.map((scene) => scene.id);
    for (const id of ['moment.bow', 'moment.hands-on-hips', 'moment.chin-rest', 'moment.yawn', 'moment.hug']) {
      expect(ids).toContain(id);
    }
  });

  it('座椅道具向智能体声明 seat 能力', () => {
    expect(manifest.props.find((item) => item.id === 'chair')?.seat).toBe(true);
    expect(manifest.props.find((item) => item.id === 'stool')?.seat).toBe(true);
    expect(manifest.props.find((item) => item.id === 'table')?.seat).toBeUndefined();
    const sit = petPerformanceCommandSchema.parse({ kind: 'prop', prop: 'chair', action: 'sit' });
    expect(findMissingCapabilities(sit, manifest)).toEqual([]);
  });

  it('机位/灯光/站位与舞台注册表一致', () => {
    expect(manifest.stage.camera).toEqual(Object.keys(CAMERA_RIG_VIEWS));
    expect(manifest.stage.lighting).toEqual(Object.keys(STAGE_LIGHTING_RIGS));
    expect(manifest.stage.slots).toEqual(Object.keys(STAGE_SLOT_POINTS));
    expect(manifest.stage.defaultMoveDurationMs).toBeGreaterThan(0);
  });

  it('动作时长与循环标记来自注册表', () => {
    for (const motion of MOTIONS) {
      const entry = manifest.motions.find((item) => item.id === motion.id);
      expect(entry?.durationMs, motion.id).toBe(motion.durationMs);
      expect(entry?.durationMs, motion.id).toBeGreaterThan(0);
      expect(entry?.loop, motion.id).toBe(motion.loop ?? false);
    }
  });

  it('道具能力字段来自 manifest（手持/场景、落点、可用动作）', () => {
    for (const prop of Object.values(PROPS)) {
      const entry = manifest.props.find((item) => item.id === prop.id);
      expect(entry?.kind, prop.id).toBe(prop.kind);
      expect(entry?.license, prop.id).toBe(prop.license);
      expect(entry?.restY, prop.id).toBe(prop.restY);
      expect(entry?.topY, prop.id).toBe(prop.topY);
      expect(entry?.use, prop.id).toBe(prop.usePose);
    }
  });

  it('场戏引用的道具都能在清单里解析', () => {
    const known = new Set(manifest.props.map((prop) => prop.id));
    for (const scene of BUILT_IN_SCENES) {
      for (const prop of scenePropIds(scene)) {
        expect(known.has(prop), `${scene.id} → ${prop}`).toBe(true);
      }
    }
  });

  it('已知指令不报缺失，未知动作报 unknown', () => {
    const known = petPerformanceCommandSchema.parse({
      kind: 'scene',
      sceneId: manifest.scenes[0]!.id,
    });
    expect(findMissingCapabilities(known, manifest)).toEqual([]);
    const unknown = petPerformanceCommandSchema.parse({ kind: 'motion', id: 'motion.none' });
    expect(findMissingCapabilities(unknown, manifest)).toEqual([
      { kind: 'motion', id: 'motion.none' },
    ]);
    for (const id of ['procedural:motion.wave', 'vrma:wave', 'motion:old.vrma']) {
      const command = petPerformanceCommandSchema.parse({ kind: 'motion', id });
      expect(findMissingCapabilities(command, manifest)).toEqual([]);
    }
    const unknownAlias = petPerformanceCommandSchema.parse({
      kind: 'motion', id: 'procedural:motion.none',
    });
    expect(findMissingCapabilities(unknownAlias, manifest)).toEqual([
      { kind: 'motion', id: 'procedural:motion.none' },
    ]);
  });
});
