import { CORE_CAPABILITIES } from './definitions-core';
import { LIFE_CAPABILITIES } from './definitions-life';
import type { CapabilityId, CapabilitySpec } from './types';

/** 清单版本：受管字段语义（开关/依赖/默认值语义）变化时递增，用于触发可选升级提示 */
export const CAPABILITY_MANIFEST_VERSION = 1;

export const CAPABILITIES: readonly CapabilitySpec[] = [...CORE_CAPABILITIES, ...LIFE_CAPABILITIES];

const CAPABILITY_MAP = new Map<string, CapabilitySpec>(CAPABILITIES.map((spec) => [spec.id, spec]));

export function getCapabilitySpec(id: string): CapabilitySpec | undefined {
  return CAPABILITY_MAP.get(id);
}

export function requireCapabilitySpec(id: CapabilityId): CapabilitySpec {
  const spec = CAPABILITY_MAP.get(id);
  if (!spec) throw new Error(`能力清单缺少定义：${id}`);
  return spec;
}
