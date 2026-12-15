import type { UnifiedRig } from './types';

export type CatalogRigSource = 'explicit' | 'vrm-metadata' | 'unknown';

export interface CatalogRigResolution {
  rig?: UnifiedRig;
  rigSource: CatalogRigSource;
}

interface VrmMetadataAvatar {
  id: string;
  fileRef: string;
  meta: { vrmVersion?: '0.x' | '1.0' } | null | undefined;
}

/**
 * 只解析导入时已记录的 VRM 版本，不把它等同于“当前实例加载/动态评审通过”。
 * 内置模型和 Live2D 没有可靠元数据时保持 unknown，由运行时实例另行上报。
 */
export function resolveCatalogRig(args: {
  explicitRig: string | null;
  modelId: string | null;
  avatars: readonly VrmMetadataAvatar[];
}): CatalogRigResolution {
  if (args.explicitRig === 'vrm0' || args.explicitRig === 'vrm1' ||
      args.explicitRig === 'live2d') {
    return { rig: args.explicitRig, rigSource: 'explicit' };
  }
  if (!args.modelId?.startsWith('vrm:')) return { rigSource: 'unknown' };
  const reference = args.modelId.slice('vrm:'.length);
  const matches = args.avatars.filter((item) => item.id === reference || item.fileRef === reference);
  if (matches.length !== 1) return { rigSource: 'unknown' };
  const meta = matches[0]?.meta;
  const version = meta && typeof meta === 'object' && !Array.isArray(meta)
    ? meta.vrmVersion
    : undefined;
  if (version === '0.x') return { rig: 'vrm0', rigSource: 'vrm-metadata' };
  if (version === '1.0') return { rig: 'vrm1', rigSource: 'vrm-metadata' };
  return { rigSource: 'unknown' };
}
