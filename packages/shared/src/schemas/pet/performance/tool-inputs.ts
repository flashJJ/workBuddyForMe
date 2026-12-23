/**
 * v6.3 M3：智能体表演工具的共享入参契约。
 *
 * 内部工具（core）与 Pet MCP 共用这里的 zod / JSON Schema / 描述，
 * 避免两套工具面在字段与校验上漂移；转换函数统一产出 M0 指令。
 * v7.22：zod 入参契约拆到 tool-inputs/schemas.ts，此处保留转换函数与过滤逻辑并继续 `export *`。
 */
import type { PetCapabilityManifest } from '../capabilities/schema';
import type { PetPerformanceAction, PetSceneDirective, PetSequenceDirective } from './directives';
import type { PetPerformanceProgram } from './program';
import type {
  PetActInput,
  PetCapabilitiesInput,
  PetPerformItemsInput,
  PetPerformSceneInput,
  PetPropInput,
  PetSayInput,
  PetStageInput,
} from './tool-inputs/schemas';

export * from './tool-inputs/schemas';

export function toSayDirective(input: PetSayInput): PetPerformanceAction {
  return {
    kind: 'say',
    text: input.text,
    ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    ...(input.expression ? { expression: input.expression } : {}),
  };
}

export function toActDirective(input: PetActInput): PetPerformanceAction {
  if (input.kind === 'expression') {
    return {
      kind: 'expression',
      tag: input.tag!,
      ...(input.intensity !== undefined ? { intensity: input.intensity } : {}),
      ...(input.holdMs !== undefined ? { holdMs: input.holdMs } : {}),
    };
  }
  if (input.kind === 'motion') {
    return {
      kind: 'motion',
      id: input.id!,
      ...(input.loop !== undefined ? { loop: input.loop } : {}),
      ...(input.fadeMs !== undefined ? { fadeMs: input.fadeMs } : {}),
    };
  }
  return {
    kind: 'pose',
    id: input.id!,
    ...(input.holdMs !== undefined ? { holdMs: input.holdMs } : {}),
  };
}

export function toPropDirective(input: PetPropInput): PetPerformanceAction {
  return {
    kind: 'prop',
    prop: input.prop,
    action: input.action,
    ...(input.hand ? { hand: input.hand } : {}),
    ...(input.slot ? { slot: input.slot } : {}),
    ...(input.position ? { position: input.position } : {}),
  };
}

export function toStageDirective(input: PetStageInput): PetPerformanceAction {
  if (input.action === 'lighting') {
    return { kind: 'lighting', preset: input.preset };
  }
  if (input.action === 'camera') {
    return {
      kind: 'camera',
      preset: input.preset,
      ...(input.target ? { target: input.target } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    };
  }
  return {
    kind: 'move',
    to: input.to,
    ...(input.facing ? { facing: input.facing } : {}),
    ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  };
}

export function toPerformDirective(input: PetPerformItemsInput): PetSequenceDirective {
  return {
    kind: 'sequence',
    items: input.items,
    ...(input.totalMs !== undefined ? { totalMs: input.totalMs } : {}),
    ...(input.interrupt ? { interrupt: input.interrupt } : {}),
  };
}

/** 场戏入参 → 单条 scene 指令（与 sequence/program 同走桌宠执行器） */
export function toSceneDirective(input: PetPerformSceneInput): PetSceneDirective {
  return { kind: 'scene', sceneId: input.sceneId };
}

/** 节目 → 与手写 items 同形的 sequence 指令 */
export function toProgramDirective(program: PetPerformanceProgram): PetSequenceDirective {
  return {
    kind: 'sequence',
    items: program.items,
    ...(program.totalMs !== undefined ? { totalMs: program.totalMs } : {}),
  };
}

/** 能力清单过滤/分页：query 按 id 子串匹配，kind 指定时只返回该分组 */
export function filterPetCapabilityManifest(
  manifest: PetCapabilityManifest,
  input: PetCapabilitiesInput = {},
  programs: readonly PetPerformanceProgram[] = [],
): Record<string, unknown> {
  const limit = input.limit ?? 100;
  const offset = input.offset ?? 0;
  const query = input.query?.trim().toLowerCase();
  const page = <T>(list: readonly T[]): T[] => list.slice(offset, offset + limit);
  const byId = <T extends { id: string }>(list: readonly T[]): T[] =>
    page(list.filter((item) => !query || item.id.toLowerCase().includes(query)));
  const strings = (list: readonly string[]): string[] =>
    page(list.filter((item) => !query || item.toLowerCase().includes(query)));
  /** 节目按 id/name 过滤，只回可枚举的最小面（执行时再取完整条目） */
  const summarizePrograms = () =>
    page(
      programs.filter(
        (item) =>
          !query ||
          item.id.toLowerCase().includes(query) ||
          item.name.toLowerCase().includes(query),
      ),
    ).map((item) => ({
      id: item.id,
      name: item.name,
      durationMs: item.totalMs ?? item.items[item.items.length - 1]?.atMs ?? 0,
      steps: item.items.length,
    }));

  const base = { version: manifest.version, digest: manifest.digest };
  switch (input.kind) {
    case 'motions':
      return { ...base, kind: 'motions', items: byId(manifest.motions) };
    case 'poses':
      return { ...base, kind: 'poses', items: strings(manifest.poses) };
    case 'expressions':
      return { ...base, kind: 'expressions', items: strings(manifest.expressions) };
    case 'props':
      return { ...base, kind: 'props', items: byId(manifest.props) };
    case 'scenes':
      return { ...base, kind: 'scenes', items: byId(manifest.scenes) };
    case 'stage':
      return { ...base, kind: 'stage', items: manifest.stage };
    case 'say':
      return { ...base, kind: 'say', items: manifest.say };
    case 'programs':
      return { ...base, kind: 'programs', items: summarizePrograms() };
    default:
      return {
        ...base,
        motions: byId(manifest.motions),
        poses: strings(manifest.poses),
        expressions: strings(manifest.expressions),
        props: byId(manifest.props),
        scenes: byId(manifest.scenes),
        stage: manifest.stage,
        say: manifest.say,
        limits: manifest.limits,
        programs: summarizePrograms(),
      };
  }
}

