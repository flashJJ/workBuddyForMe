/**
 * v6.13 M1：演出引用统一校验器。
 *
 * 加载期（内容包）、生成期与运行期共用同一实现：
 * - 场景组 → 道具 must exist 且为 stage、实例键不重复、与已有 id 冲突拒绝；
 * - 客串角色卡 → 模型必须已登记；
 * - 剧本 → cast 里的 guest 引用、guest 模型、prop/scene cue 的 id 必须能解析。
 */

import { cameraTargetProp, type Cue } from '../../cues';
import type { Scene } from '../../scene';
import type { GuestCard } from './guest-pack';
import type { SceneSetPreset, SceneSetSpec } from './scene-set-pack';

export interface PerformanceRefProp {
  kind: 'hand' | 'stage';
}

export interface PerformanceRefCatalog {
  /** 已登记道具（内置 + 已启用的内容包） */
  props: Readonly<Record<string, PerformanceRefProp>>;
  /** 已登记场景组 id（内置 + 已启用的内容包） */
  sceneSets: readonly string[];
  /** 已登记客串角色卡 id */
  guests: readonly string[];
  /** 已登记形象 id（vrm:builtin:* / vrm:<fileRef> / Live2D id） */
  models: readonly string[];
  /** 常驻演员 id（actor:<id>）；缺省不校验常驻 cast */
  actors?: readonly string[];
}

export interface PerformanceRefInput {
  sceneSets?: readonly SceneSetSpec[];
  guests?: readonly GuestCard[];
  scenes?: readonly Scene[];
}

export type PerformanceRefScope = 'scene-set' | 'guest' | 'scene';

export interface PerformanceRefProblem {
  scope: PerformanceRefScope;
  id: string;
  reason: string;
}

const PRESET_KEYS: readonly SceneSetPreset[] = ['pet', 'stage'];

function checkSceneSet(
  spec: SceneSetSpec,
  catalog: PerformanceRefCatalog,
  problems: PerformanceRefProblem[],
): void {
  if (catalog.sceneSets.includes(spec.id)) {
    problems.push({ scope: 'scene-set', id: spec.id, reason: 'id-conflict' });
    return;
  }
  for (const preset of PRESET_KEYS) {
    const items = spec.presets[preset];
    if (!items) continue;
    const keys = new Set<string>();
    for (const item of items) {
      const prop = catalog.props[item.id];
      if (!prop) problems.push({ scope: 'scene-set', id: spec.id, reason: `prop:unknown:${item.id}` });
      else if (prop.kind !== 'stage') {
        problems.push({ scope: 'scene-set', id: spec.id, reason: `prop:not-stage:${item.id}` });
      }
      const key = item.key ?? item.id;
      if (keys.has(key)) problems.push({ scope: 'scene-set', id: spec.id, reason: `key:duplicate:${key}` });
      keys.add(key);
    }
  }
}

function checkGuestCard(
  card: GuestCard,
  catalog: PerformanceRefCatalog,
  problems: PerformanceRefProblem[],
): void {
  if (!catalog.models.includes(card.model)) {
    problems.push({ scope: 'guest', id: card.id, reason: `model:unknown:${card.model}` });
  }
}

function checkCue(
  cue: Cue,
  scene: Scene,
  catalog: PerformanceRefCatalog,
  problems: PerformanceRefProblem[],
): void {
  // v6.17：镜头可以对准道具，目标 id 必须已登记
  if (cue.kind === 'camera') {
    const prop = cameraTargetProp(cue.target);
    if (prop !== null && !catalog.props[prop]) {
      problems.push({ scope: 'scene', id: scene.id, reason: `prop:unknown:${prop}` });
    }
    return;
  }
  if (cue.kind === 'prop' && !catalog.props[cue.prop]) {
    problems.push({ scope: 'scene', id: scene.id, reason: `prop:unknown:${cue.prop}` });
    return;
  }
  if (cue.kind === 'scene' && !catalog.sceneSets.includes(cue.scene)) {
    problems.push({ scope: 'scene', id: scene.id, reason: `scene:unknown:${cue.scene}` });
    return;
  }
  if (cue.kind === 'branch') {
    for (const branchCue of [...cue.then, ...(cue.else ?? [])]) {
      checkCue(branchCue, scene, catalog, problems);
    }
  }
}

function checkScene(
  scene: Scene,
  catalog: PerformanceRefCatalog,
  problems: PerformanceRefProblem[],
): void {
  const declaredGuests = new Set((scene.guests ?? []).map((guest) => guest.id));
  for (const ref of scene.cast ?? []) {
    const stripped = ref.replace(/^actor:/, '');
    if (stripped.startsWith('guest:')) {
      const id = stripped.slice('guest:'.length);
      if (!declaredGuests.has(id) && !catalog.guests.includes(id)) {
        problems.push({ scope: 'scene', id: scene.id, reason: `guest:undeclared:${id}` });
      }
      continue;
    }
    if (catalog.actors && !catalog.actors.includes(ref)) {
      problems.push({ scope: 'scene', id: scene.id, reason: `actor:unknown:${ref}` });
    }
  }
  for (const guest of scene.guests ?? []) {
    if (guest.model) {
      if (!catalog.models.includes(guest.model)) {
        problems.push({ scope: 'scene', id: scene.id, reason: `guest:model:unknown:${guest.model}` });
      }
    } else if (!catalog.guests.includes(guest.id)) {
      problems.push({ scope: 'scene', id: scene.id, reason: `guest:card:missing:${guest.id}` });
    }
  }
  // v6.16 M1：多幕换景引用的场景组必须已登记
  for (const act of scene.acts ?? []) {
    if (act.scene && !catalog.sceneSets.includes(act.scene)) {
      problems.push({ scope: 'scene', id: scene.id, reason: `scene:unknown:${act.scene}` });
    }
  }
  // v6.17：导演轨道的镜头目标同样走注册表校验（directorCues 会编译成 camera cue）
  for (const step of scene.director?.camera ?? []) {
    const prop = cameraTargetProp(step.target);
    if (prop !== null && !catalog.props[prop]) {
      problems.push({ scope: 'scene', id: scene.id, reason: `prop:unknown:${prop}` });
    }
  }
  for (const beat of scene.beats) checkCue(beat.cue, scene, catalog, problems);
}

export function validatePerformanceRefs(
  input: PerformanceRefInput,
  catalog: PerformanceRefCatalog,
): PerformanceRefProblem[] {
  const problems: PerformanceRefProblem[] = [];
  for (const spec of input.sceneSets ?? []) checkSceneSet(spec, catalog, problems);
  for (const card of input.guests ?? []) checkGuestCard(card, catalog, problems);
  for (const scene of input.scenes ?? []) checkScene(scene, catalog, problems);
  return problems;
}
