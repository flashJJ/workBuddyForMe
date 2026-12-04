/**
 * v3.0 剧本引擎：Scene / Beat 契约。
 *
 * 一场戏 = 触发键 + 优先级 + 冷却 + 门控 + 相对时间轴（beats）。
 * beat 的轨道由 cue 的 kind 推导（cueTrack），避免 track 与 cue 两处声明漂移；
 * beat 必须按 at 升序，保证 Director 单时钟顺序推进。
 */

import { z } from 'zod';
import { cueSchema, type Cue } from './cues';
import { conditionSchema } from './conditions';
import { showTypeSchema, stagePresetSchema } from './show';
import { BEAT_MAX_MS, idSchema } from './scene/limits';
import { guestSchema, SCENE_MAX_GUESTS, type SceneGuest } from './scene/guests';
import {
  sceneDirectorSchema,
  validateDirectorPlan,
} from './scene/director';

/** 轨道：body / world 独占，其余可并行（09 文档 §2）；camera 为 v6.0 新增 */
export const SCRIPT_TRACKS = ['body', 'face', 'look', 'voice', 'ui', 'world', 'camera'] as const;
export type ScriptTrack = (typeof SCRIPT_TRACKS)[number];

/** v6.0：剧本 schema 版本；缺失按 v1 处理，旧剧本零回归 */
export const SCRIPT_SCHEMA_VERSION = 2;
export const LEGACY_SCRIPT_SCHEMA_VERSION = 1;

/** 读取场景版本（缺省 v1） */
export function sceneSchemaVersion(scene: { schemaVersion?: number }): number {
  return scene.schemaVersion ?? LEGACY_SCRIPT_SCHEMA_VERSION;
}

/** v6.0 M5：收集 cue（含 branch 递归）声明的执行角色 */
export function collectCueActors(cue: Cue, out: Set<string> = new Set()): Set<string> {
  const actor = (cue as { actor?: unknown }).actor;
  if (typeof actor === 'string' && actor.trim()) out.add(actor.trim());
  if (cue.kind === 'branch') {
    for (const child of cue.then) collectCueActors(child, out);
    for (const child of cue.else ?? []) collectCueActors(child, out);
  }
  return out;
}

/** 该 cue 是否使用了 v2 才有的能力（用于 schema 版本门禁） */
export function cueRequiresV2(cue: Cue): boolean {
  switch (cue.kind) {
    case 'sequence':
    case 'camera':
      return true;
    case 'scale':
      return true;
    case 'motion':
      return cue.direction !== undefined;
    case 'move':
      return cue.to !== undefined || cue.facing !== undefined || cue.speed !== undefined;
    case 'prop':
      return (
        cue.pair !== undefined ||
        (cue.action !== 'attach' &&
          cue.action !== 'detach' &&
          cue.action !== 'show' &&
          cue.action !== 'hide')
      );
    case 'branch':
      return (
        cue.then.some((child) => cueRequiresV2(child)) ||
        (cue.else?.some((child) => cueRequiresV2(child)) ?? false)
      );
    default:
      return false;
  }
}

export const EXCLUSIVE_TRACKS: ReadonlySet<ScriptTrack> = new Set(['body', 'world']);

/** Cue → 所属轨道；wait / branch 不占轨道（返回 null） */
export function cueTrack(cue: Cue): ScriptTrack | null {
  switch (cue.kind) {
    case 'pose':
    case 'gesture':
    case 'motion':
    case 'behavior':
    case 'sequence':
    case 'scale':
      return 'body';
    case 'expression':
      return 'face';
    case 'look':
      return 'look';
    case 'line':
    case 'speak':
    case 'sound':
      return 'voice';
    case 'effect':
      return 'ui';
    case 'move':
    case 'emit':
    case 'prop':
    case 'scene':
      return 'world';
    case 'camera':
      return 'camera';
    case 'wait':
    case 'branch':
      return null;
  }
}

/** 优先级：沿用 04 —— 0 拖拽/落地，1 触摸反应，2 环境行为，3 待机/呼吸 */
export const SCENE_PRIORITIES = [0, 1, 2, 3] as const;
export type ScenePriority = (typeof SCENE_PRIORITIES)[number];
export const DEFAULT_SCENE_PRIORITY: ScenePriority = 2;

/** 抢占策略：all = 更高优先级可打断；never = 不可被抢占（落地 / 久别） */
export const SCENE_INTERRUPT_POLICIES = ['all', 'never'] as const;
export type SceneInterruptPolicy = (typeof SCENE_INTERRUPT_POLICIES)[number];

/** 单场最长 10 分钟（超时视为配置错误，防止 at 写错把场景挂死） */
export { BEAT_MAX_MS, idSchema } from './scene/limits';
/** v6.12/v6.14 M3：客串声明、声线与上限 */
export {
  SCENE_MAX_GUESTS,
  type GuestVoicePreference,
  type SceneGuest,
} from './scene/guests';
export * from './scene/director';

/** v6.0：单场最多角色数（三席 + 预留客串） */
export const SCENE_MAX_CAST = 8;

export interface Beat {
  /** 相对场景开始的毫秒 */
  at: number;
  cue: Cue;
}

export const beatSchema: z.ZodType<Beat> = z.object({
  at: z.number().int().min(0).max(BEAT_MAX_MS),
  cue: cueSchema,
});

/** beats 数组：非空 + at 升序（允许同一时刻多个 cue） */
export const beatsSchema = z
  .array(beatSchema)
  .min(1)
  .superRefine((beats, ctx) => {
    beats.forEach((beat, index) => {
      const previous = beats[index - 1]?.at ?? -1;
      if (beat.at < previous) {
        ctx.addIssue({ code: 'custom', path: [index, 'at'], message: 'beats 需按 at 升序排列' });
      }
    });
  });

/** 场景级 v2 能力（用于 schema 版本门禁） */
function sceneRequiresV2(scene: {
  showType?: unknown;
  cast?: unknown;
  stage?: unknown;
  guests?: unknown;
  director?: unknown;
  beats: Scene['beats'];
}): string | null {
  if (scene.showType !== undefined) return 'showType';
  if (scene.cast !== undefined) return 'cast';
  if (scene.stage !== undefined) return 'stage';
  if (scene.guests !== undefined) return 'guests';
  if (scene.director !== undefined) return 'director';
  for (const beat of scene.beats) {
    if (cueRequiresV2(beat.cue)) return beat.cue.kind;
  }
  return null;
}

export const sceneSchema = z
  .object({
    id: idSchema,
    /** v6.0：schema 版本；缺失按 v1 处理（旧剧本零回归） */
    schemaVersion: z.number().int().min(1).max(SCRIPT_SCHEMA_VERSION).optional(),
    /** 触发键（口径同 interaction 的 eventTriggerKey；空 = 仅手动播放） */
    triggers: z.array(z.string().trim().min(1).max(80)).default([]),
    priority: z
      .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
      .default(DEFAULT_SCENE_PRIORITY),
    cooldownMs: z.number().int().min(0).max(3_600_000).default(0),
    interrupt: z.enum(SCENE_INTERRUPT_POLICIES).default('all'),
    /** 播放前门控（满足才可入场；冷却与优先级由 Director 另算） */
    gating: conditionSchema.optional(),
    /** v6.0：演出类型（缺省按对话剧） */
    showType: showTypeSchema.optional(),
    /** v6.0：本场角色（actor:<id>）；缺省按场景默认角色 */
    cast: z.array(idSchema).max(SCENE_MAX_CAST).optional(),
    /** v6.12：客串角色（cast 中用 guest:<id> 引用） */
    guests: z.array(guestSchema).max(SCENE_MAX_GUESTS).optional(),
    /** v6.0：舞台站位 / 背景 / 灯光 */
    stage: stagePresetSchema.optional(),
    /** v6.16 M0：导演轨道（镜头/缩放/音乐/节奏） */
    director: sceneDirectorSchema.optional(),
    beats: beatsSchema,
  })
  .superRefine((scene, ctx) => {
    if (sceneSchemaVersion(scene) >= SCRIPT_SCHEMA_VERSION) {
      checkSceneActors(scene, ctx);
      checkSceneGuests(scene, ctx);
      for (const issue of validateDirectorPlan(scene.director, {
        cast: scene.cast,
        showType: scene.showType,
      })) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['director', issue.track, issue.index],
          message: issue.reason,
        });
      }
      return;
    }
    const feature = sceneRequiresV2(scene);
    if (!feature) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['schemaVersion'],
      message: `使用 v2 能力（${feature}）需要 schemaVersion: ${SCRIPT_SCHEMA_VERSION}`,
    });
  });

/** v6.0 M5：actor 必须出现在 cast 中，避免舞台把 cue 派给不存在的角色 */
function checkSceneActors(scene: Scene, ctx: z.RefinementCtx): void {
  const cast = new Set(scene.cast ?? []);
  scene.beats.forEach((beat, index) => {
    for (const actor of collectCueActors(beat.cue)) {
      if (cast.size === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['beats', index, 'cue', 'actor'],
          message: `使用 actor（${actor}）需要先声明 cast`,
        });
      } else if (!cast.has(actor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['beats', index, 'cue', 'actor'],
          message: `actor ${actor} 不在 cast 中`,
        });
      }
    }
  });
}

/** v6.12：客串声明与 cast 引用一一对应，入场/退场时间合法 */
function checkSceneGuests(scene: Scene, ctx: z.RefinementCtx): void {
  const guests = scene.guests ?? [];
  const cast = new Set(scene.cast ?? []);
  const ids = new Set<string>();
  guests.forEach((guest, index) => {
    if (ids.has(guest.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guests', index, 'id'],
        message: `客串 id 重复 ${guest.id}`,
      });
    }
    ids.add(guest.id);
    if (!cast.has(`guest:${guest.id}`)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guests', index, 'id'],
        message: `客串 ${guest.id} 未在 cast 中引用（guest:${guest.id}）`,
      });
    }
    if (guest.exitAt !== undefined && guest.exitAt <= (guest.entranceAt ?? 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guests', index, 'exitAt'],
        message: 'exitAt 必须晚于 entranceAt',
      });
    }
  });
  for (const ref of cast) {
    if (!ref.startsWith('guest:')) continue;
    if (!ids.has(ref.slice('guest:'.length))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cast'],
        message: `cast 引用了未声明的客串 ${ref}`,
      });
    }
  }
}

export type Scene = z.infer<typeof sceneSchema>;
