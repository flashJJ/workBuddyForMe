/**
 * v7.8 Task 1：同步采样与跨空间合成（TR-1.2/1.5）。
 * 只做纯归一化：窗口 DIP/物理换算与模型 scale 必须显式给出，缺失为 null/unverified。
 */
export const LOCOMOTION_SAMPLE_SCHEMA = '7.8-locomotion-sample-v1';
export const LOCOMOTION_BONE_KEYS = [
  'root', 'hips', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle', 'leftToe', 'rightToe', 'leftFoot', 'rightFoot',
] as const;
export type LocomotionBoneKey = (typeof LOCOMOTION_BONE_KEYS)[number];

export interface Vec3 { x: number; y: number; z: number }
export interface WindowSample {
  originDIP: Vec3 | null;
  originPhysical: Vec3 | null;
  displayId: string | null;
  geometryVersion: number | null;
  scaleFactor: number | null;
  windowGeneration: number | null;
  boundsGeneration: number | null;
  movementId: string | null;
}
export interface LocomotionSample {
  schema: typeof LOCOMOTION_SAMPLE_SCHEMA;
  atMs: number;
  frameId: number | null;
  frameGeneration: number | null;
  actualDt: number | null;
  modelScale: number | null;
  legLength: number | null;
  dipToMeters: number | null;
  window: WindowSample;
  local: Record<LocomotionBoneKey, Vec3 | null>;
  world: Record<LocomotionBoneKey, Vec3 | null>;
  worldAvailable: boolean;
  reason: string | null;
}

type VecInput = Vec3 | [number, number, number] | null | undefined;
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
export function readVec3(value: unknown): Vec3 | null {
  if (Array.isArray(value)) {
    const [x, y, z] = value;
    return finite(x) && finite(y) && finite(z) ? { x, y, z } : null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return finite(record.x) && finite(record.y) && finite(record.z)
    ? { x: record.x as number, y: record.y as number, z: record.z as number } : null;
}
function positive(value: unknown): number | null {
  return finite(value) && value > 0 ? value : null;
}
function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function emptyBones(): Record<LocomotionBoneKey, Vec3 | null> {
  return Object.fromEntries(LOCOMOTION_BONE_KEYS.map((key) => [key, null])) as Record<LocomotionBoneKey, Vec3 | null>;
}

export interface RawWindowInput {
  originDIP?: VecInput;
  originPhysical?: VecInput;
  displayId?: string;
  geometryVersion?: number;
  scaleFactor?: number;
  windowGeneration?: number;
  boundsGeneration?: number;
  movementId?: string | null;
}
export function normalizeWindowSample(input: RawWindowInput | undefined): WindowSample {
  const dip = readVec3(input?.originDIP);
  const physical = readVec3(input?.originPhysical);
  return {
    originDIP: dip,
    originPhysical: physical,
    displayId: typeof input?.displayId === 'string' && input.displayId.length > 0 ? input.displayId : null,
    geometryVersion: nonNegativeInt(input?.geometryVersion),
    scaleFactor: positive(input?.scaleFactor),
    windowGeneration: nonNegativeInt(input?.windowGeneration),
    boundsGeneration: nonNegativeInt(input?.boundsGeneration),
    movementId: typeof input?.movementId === 'string' && input.movementId.length > 0 ? input.movementId : null,
  };
}

/** 世界 = 窗口原点 DIP × dipToMeters + 局部 × modelScale（只乘一次，不再乘 scene.scale）。 */
export function composeWorldPoint(
  local: VecInput,
  windowOriginDIP: VecInput,
  dipToMeters: number | null | undefined,
  modelScale: number | null | undefined,
): Vec3 | null {
  const point = readVec3(local);
  const origin = readVec3(windowOriginDIP);
  const dip = positive(dipToMeters);
  const model = positive(modelScale);
  if (!point || !origin || dip === null || model === null) return null;
  return {
    x: origin.x * dip + point.x * model,
    y: point.y * model,
    z: origin.z * dip + point.z * model,
  };
}

export interface RawLocomotionSample {
  atMs?: number;
  frameId?: number;
  frameGeneration?: number;
  actualDt?: number | null;
  modelScale?: number | null;
  legLength?: number | null;
  dipToMeters?: number | null;
  window?: RawWindowInput;
  bones?: Partial<Record<LocomotionBoneKey, VecInput>>;
}
function calibrationValid(window: WindowSample, dipToMeters: number | null): boolean {
  return Boolean(
    window.originDIP && window.displayId && window.geometryVersion !== null &&
    window.windowGeneration !== null && window.movementId && window.scaleFactor !== null && dipToMeters !== null,
  );
}

/** 单帧采样：缺骨/缺标定保持 null；worldAvailable 仅当显式标定成立。 */
export function buildLocomotionSample(input: RawLocomotionSample): LocomotionSample | null {
  if (!finite(input.atMs) || input.atMs < 0) return null;
  const window = normalizeWindowSample(input.window);
  const dipToMeters = positive(input.dipToMeters);
  const modelScale = positive(input.modelScale);
  const local = emptyBones();
  for (const key of LOCOMOTION_BONE_KEYS) local[key] = readVec3(input.bones?.[key]);
  const world = emptyBones();
  const worldAvailable = calibrationValid(window, dipToMeters) && modelScale !== null;
  if (worldAvailable) {
    for (const key of LOCOMOTION_BONE_KEYS) {
      world[key] = composeWorldPoint(local[key], window.originDIP, dipToMeters, modelScale);
    }
  }
  return {
    schema: LOCOMOTION_SAMPLE_SCHEMA,
    atMs: input.atMs,
    frameId: nonNegativeInt(input.frameId),
    frameGeneration: nonNegativeInt(input.frameGeneration),
    actualDt: finite(input.actualDt) && input.actualDt >= 0 ? input.actualDt : null,
    modelScale,
    legLength: positive(input.legLength),
    dipToMeters,
    window,
    local,
    world,
    worldAvailable,
    reason: worldAvailable ? null : (calibrationValid(window, dipToMeters) ? 'invalid-model-scale' : 'unverified-calibration'),
  };
}

/** 序列校验：代际/标定缺口或窗口 generation 变化时整段不可用，不输出部分轨迹。 */
export function validateSampleSeries(samples: LocomotionSample[]): { ok: boolean; reason: string | null } {
  if (samples.length < 2) return { ok: false, reason: 'insufficient-samples' };
  const first = samples[0]!;
  if (!first.worldAvailable) return { ok: false, reason: first.reason ?? 'unverified-calibration' };
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1]!;
    const current = samples[index]!;
    if (current.atMs - previous.atMs > 250 || current.atMs <= previous.atMs) {
      return { ok: false, reason: 'time-gap' };
    }
    if (!current.worldAvailable) return { ok: false, reason: current.reason ?? 'unverified-calibration' };
    if (current.window.windowGeneration !== first.window.windowGeneration ||
        current.window.geometryVersion !== first.window.geometryVersion ||
        current.window.movementId !== first.window.movementId) {
      return { ok: false, reason: 'generation-mismatch' };
    }
  }
  return { ok: true, reason: null };
}
