/**
 * 剧本白名单与时间约束校验（P8.1）：把非法 cue 从场景里剔除并记录原因。
 *
 * 校验对象是 `validation/registry.ts` 导出的同一套原语目录：
 * - pose → pose 预设 / 姿势注册表
 * - gesture / look / expression → shared schema 枚举
 * - motion.* → 内部 MOTIONS；motion:* → VRMA fileRef（非空且长度合法）
 * - behavior.* → BEHAVIORS
 * - line/speak pool → PET_LINE_POOLS
 * - prop → prop-manifest，并校验动作与 hand/stage 类型匹配
 *
 * 时间约束：beat.at 必须落在 0..BEAT_MAX_MS；乱序 beat 会先稳定排序再校验；
 * cue 自带时长（wait/holdMs/ms）与权重（intensity/weight）超出范围即丢弃。
 * branch 递归清洗；清洗后为空的 branch 整条丢弃。
 */
import {
  BEAT_MAX_MS,
  type Cue,
  type Scene,
} from '@wbfm/shared/schemas';
import { MAX_PROPS_PER_SCENE } from '@wbfm/shared/schemas';
import type { MotionContent } from '../../animation';
import type { PropRegistry } from '../../vrm/props/prop-manifest';
import { createScriptPrimitiveSets, type ScriptPrimitiveSets } from './registry';
import { cueIssue, sequenceStepIssue } from './validate-cue-issues';

export interface ValidateSceneOptions {
  /** 额外允许的 pose 预设（与适配器的 presets 保持一致） */
  presets?: readonly string[];
  /** v4.0：按会话内容快照校验；缺省使用内置内容 */
  content?: MotionContent;
  /** v4.3 M3：内置 + 包内道具注册表；缺省使用内置道具 */
  props?: PropRegistry;
}

export interface SceneValidationResult {
  scene: Scene;
  /** `${sceneId}#beatIndex[.then]` → 原因 */
  dropped: string[];
}

function primitivesFor(options?: ValidateSceneOptions): ScriptPrimitiveSets {
  // v6.13 M3：每次按当前注册表派生，内容包新增场景组/角色卡无需刷新模块常量
  return createScriptPrimitiveSets(options?.presets ?? [], options?.content, options?.props);
}

/** T3.5：单场最多 4 件道具；超出的道具 cue 被剔除（branch 内不计） */
function applyPropBudget(
  beats: Scene['beats'],
  sceneId: string,
  dropped: string[],
): Scene['beats'] {
  const allowed = new Set<string>();
  return beats.filter((beat, index) => {
    if (beat.cue.kind !== 'prop') return true;
    const ids = [beat.cue.prop, ...(beat.cue.pair ? [beat.cue.pair.base, beat.cue.pair.on] : [])];
    const fresh = ids.filter((id) => !allowed.has(id));
    if (allowed.size + fresh.length > MAX_PROPS_PER_SCENE) {
      dropped.push(`${sceneId}#${index}: 单场道具超过 ${MAX_PROPS_PER_SCENE} 件`);
      return false;
    }
    for (const id of fresh) allowed.add(id);
    return true;
  });
}

function sanitizeCue(
  cue: Cue,
  path: string,
  dropped: string[],
  primitives: ScriptPrimitiveSets,
): Cue | null {
  // T1.5：sequence 中个别步骤资源缺失时只剔除该步，保留可播的首个合法步骤
  if (cue.kind === 'sequence') {
    const steps: typeof cue.steps = [];
    cue.steps.forEach((step, index) => {
      const issue = sequenceStepIssue(step, primitives);
      if (issue) dropped.push(`${path}.steps[${index}]: ${issue}`);
      else steps.push(step);
    });
    if (steps.length === 0) {
      dropped.push(`${path}: sequence 无合法步骤`);
      return null;
    }
    return { ...cue, steps };
  }
  if (cue.kind === 'branch') {
    const then = sanitizeCues(cue.then, `${path}.then`, dropped, primitives);
    const otherwise = cue.else
      ? sanitizeCues(cue.else, `${path}.else`, dropped, primitives)
      : undefined;
    if (then.length === 0 && (!otherwise || otherwise.length === 0)) {
      dropped.push(`${path}: branch 无合法 cue`);
      return null;
    }
    return otherwise ? { ...cue, then, else: otherwise } : { ...cue, then, else: undefined };
  }
  const issue = cueIssue(cue, primitives);
  if (issue) {
    dropped.push(`${path}: ${issue}`);
    return null;
  }
  return cue;
}

function sanitizeCues(
  cues: readonly Cue[],
  path: string,
  dropped: string[],
  primitives: ScriptPrimitiveSets,
): Cue[] {
  const out: Cue[] = [];
  cues.forEach((cue, index) => {
    const clean = sanitizeCue(cue, `${path}[${index}]`, dropped, primitives);
    if (clean) out.push(clean);
  });
  return out;
}

/** 清洗单个场景；返回剔除后的场景与丢弃原因 */
export function validateScene(
  scene: Scene,
  options?: ValidateSceneOptions,
): SceneValidationResult {
  const primitives = primitivesFor(options);
  const dropped: string[] = [];
  const ordered = scene.beats.map((beat, index) => ({ beat, index }));
  // 稳定排序：同一 at 的 beat 保持声明顺序（生成器可能不保证有序）
  ordered.sort((a, b) => a.beat.at - b.beat.at || a.index - b.index);
  if (ordered.some((item, index) => item.index !== index)) {
    dropped.push(`${scene.id}: beats 乱序，已按 at 排序`);
  }
  const beats: Scene['beats'] = [];
  for (const { beat, index } of ordered) {
    if (!Number.isFinite(beat.at) || beat.at < 0 || beat.at > BEAT_MAX_MS) {
      dropped.push(`${scene.id}#${index}: beat at 超出 0..${BEAT_MAX_MS}`);
      continue;
    }
    const cue = sanitizeCue(beat.cue, `${scene.id}#${index}`, dropped, primitives);
    if (cue) beats.push({ ...beat, cue });
  }
  const budgeted = applyPropBudget(beats, scene.id, dropped);
  if (budgeted.length === 0) dropped.push(`${scene.id}: 无合法 beat`);
  return { scene: { ...scene, beats: budgeted }, dropped };
}

/** 批量清洗；dropped 汇总所有场景 */
export function validateScenes(
  scenes: readonly Scene[],
  options?: ValidateSceneOptions,
): { scenes: Scene[]; dropped: string[] } {
  const dropped: string[] = [];
  const clean: Scene[] = [];
  for (const scene of scenes) {
    const result = validateScene(scene, options);
    clean.push(result.scene);
    dropped.push(...result.dropped);
  }
  return { scenes: clean, dropped };
}
