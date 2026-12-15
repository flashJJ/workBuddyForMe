/**
 * 服务端当前实例能力 provider：桌面状态通道 + 真实动作目录。
 * 仅由 Web 容器 / Pet MCP 路由引用，不能打进桌宠客户端包。
 */
import { createPetChannelClient, type PetChannelClient } from '@wbfm/core/pet';
import type { PetCapabilityManifest } from '@wbfm/shared/schemas';
import {
  normalizeRig,
  projectUnifiedMotionCatalog,
  type UnifiedRig,
} from '@/features/avatar/motion/catalog';
import { getPetCapabilityManifest } from './manifest';
import { withCatalogMotions } from './dynamic-manifest';

const STATUS_TIMEOUT_MS = 1_500;

export interface MotionManifestSource {
  list(): unknown[];
}

export function buildRigScopedPetManifest(
  motions: MotionManifestSource,
  rig: UnifiedRig | null,
): PetCapabilityManifest {
  const catalog = projectUnifiedMotionCatalog({
    motions: [],
    motionAssets: motions.list(),
    ...(rig ? { rig } : {}),
  });
  return withCatalogMotions(getPetCapabilityManifest(), { rig, catalog });
}

/** 通道不可用/旧桌面无 rig 时不猜模型；只有状态查询失败才回退静态清单。 */
export async function getCurrentPetCapabilityManifest(options: {
  motions: MotionManifestSource;
  client?: PetChannelClient;
}): Promise<PetCapabilityManifest> {
  const client = options.client ?? createPetChannelClient({ timeoutMs: STATUS_TIMEOUT_MS });
  try {
    // 即使调用方复用 35s 表演 client，状态探测也必须独立快速失败。
    const status = await client.status(AbortSignal.timeout(STATUS_TIMEOUT_MS));
    const rig = status.open === false ? null : normalizeRig(status.rig) ?? null;
    return buildRigScopedPetManifest(options.motions, rig);
  } catch {
    return getPetCapabilityManifest();
  }
}
