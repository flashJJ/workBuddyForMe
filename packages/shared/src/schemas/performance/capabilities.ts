/**
 * v7.71 U1-1：Actor 表现能力的只读描述与旧 Pet manifest 投影。
 * declared 只代表注册表声明；runtime-probe 才能表达当前模型/窗口实测结果。
 */
import { z } from 'zod';
import type { PetCapabilityManifest } from '../pet/capabilities/schema';
import { PERFORMANCE_CHANNELS, type PerformanceChannel } from './intent';

export const PERFORMANCE_RIGS = ['vrm0', 'vrm1', 'live2d', 'unknown'] as const;
export type PerformanceRig = (typeof PERFORMANCE_RIGS)[number];

export const PERFORMANCE_CAPABILITY_SOURCES = ['pet-manifest', 'runtime-probe', 'declared'] as const;
export type PerformanceCapabilitySource = (typeof PERFORMANCE_CAPABILITY_SOURCES)[number];

export const actorCapabilitiesSchema = z.object({
  actorId: z.string().trim().min(1).max(80),
  rig: z.enum(PERFORMANCE_RIGS),
  channels: z.array(z.enum(PERFORMANCE_CHANNELS)).max(PERFORMANCE_CHANNELS.length),
  source: z.enum(PERFORMANCE_CAPABILITY_SOURCES),
  generation: z.number().int().nonnegative(),
  observedAt: z.number().int().nonnegative().optional(),
  limitations: z.array(z.string().trim().min(1).max(160)).max(24).optional(),
}).strict();
export type ActorCapabilities = z.infer<typeof actorCapabilitiesSchema>;

/**
 * 只投影 manifest 明确非空的能力。stage.slots 不证明已接线 root-local move，
 * 因此不猜 root-local；window-bounds/desktop-observe/desktop-write/gaze/scale 也不猜。
 */
export function declaredChannelsFromPetManifest(
  manifest: PetCapabilityManifest,
): PerformanceChannel[] {
  const channels: PerformanceChannel[] = [];
  if (manifest.expressions.length > 0) channels.push('face');
  if (manifest.say.maxChars > 0) channels.push('subtitle');
  if (manifest.motions.length > 0 || manifest.poses.length > 0 ||
      manifest.props.some((prop) => prop.seat === true)) {
    channels.push('body');
  }
  if (manifest.props.length > 0) channels.push('prop');
  if (manifest.scenes.length > 0) channels.push('scene');
  if (manifest.stage.camera.length > 0) channels.push('camera');
  if (manifest.stage.lighting.length > 0) channels.push('lighting');
  return channels;
}

export function actorCapabilitiesFromPetManifest(args: {
  actorId: string;
  manifest: PetCapabilityManifest;
  generation: number;
  rig?: PerformanceRig;
  observedAt?: number;
  limitations?: readonly string[];
}): ActorCapabilities {
  return actorCapabilitiesSchema.parse({
    actorId: args.actorId,
    rig: args.rig ?? 'unknown',
    channels: declaredChannelsFromPetManifest(args.manifest),
    source: 'pet-manifest',
    generation: args.generation,
    ...(args.observedAt !== undefined ? { observedAt: args.observedAt } : {}),
    ...(args.limitations?.length ? { limitations: [...args.limitations] } : {}),
  });
}

/** 按 required 顺序去重返回缺失通道；空 required 恒为空。 */
export function missingPerformanceChannels(
  capabilities: Pick<ActorCapabilities, 'channels'>,
  required: readonly PerformanceChannel[],
): PerformanceChannel[] {
  const available = new Set(capabilities.channels);
  return [...new Set(required)].filter((channel) => !available.has(channel));
}

export function supportsPerformanceChannels(
  capabilities: Pick<ActorCapabilities, 'channels'>,
  required: readonly PerformanceChannel[],
): boolean {
  return missingPerformanceChannels(capabilities, required).length === 0;
}
