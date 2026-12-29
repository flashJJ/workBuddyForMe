/** v7.67 M2：观察运行时设置归一化（IPC/桥载荷白名单，非法值回落默认/关闭）。 */
import { normalizeObservationIntervalSec } from '@wbfm/shared/schemas';
import type { ObservationRuntimeSettings } from './contracts';

export const DISABLED_OBSERVATION_SETTINGS: ObservationRuntimeSettings = {
  enabled: false,
  petObservationIntervalSec: 300,
  petObservationScreenshot: false,
  petCloudVision: false,
  privacy: false,
};

/** 仅接受白名单字段；未知/非法值降级为关闭与默认 300 秒。 */
export function normalizeObservationSettings(raw: unknown): ObservationRuntimeSettings {
  const record = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  return {
    enabled: record.enabled === true,
    petObservationIntervalSec: normalizeObservationIntervalSec(
      record.intervalSec !== undefined ? record.intervalSec : record.petObservationIntervalSec,
    ),
    petObservationScreenshot: record.screenshot === true || record.petObservationScreenshot === true,
    petCloudVision: record.cloudVision === true || record.petCloudVision === true,
    privacy: record.privacy === true,
  };
}

/** 运行时间隔（毫秒）：始终经 normalize 归一，非法值回落 300 秒。 */
export function observationIntervalMs(settings: ObservationRuntimeSettings): number {
  return normalizeObservationIntervalSec(settings.petObservationIntervalSec) * 1000;
}

/**
 * v7.70：单次观察入口设置合并（调用方快照只可收紧，不可放宽主进程已存授权/隐私）。
 * - 隐私：任一来源为开启即按隐私处理（OR）；
 * - 截图/云端视觉：主进程已存快照与调用方快照必须同时授权（AND）；
 * - 定时开关与间隔沿用调用方快照（单次入口不受定时开关影响）。
 */
export function mergeObservationOnceSettings(
  stored: ObservationRuntimeSettings,
  override: ObservationRuntimeSettings,
): ObservationRuntimeSettings {
  return {
    ...override,
    privacy: stored.privacy === true || override.privacy === true,
    petObservationScreenshot:
      stored.petObservationScreenshot === true && override.petObservationScreenshot === true,
    petCloudVision: stored.petCloudVision === true && override.petCloudVision === true,
  };
}

/** 运行态设置 → evaluateObservationRequest/core 传输用四字段（严格对应 shared schema）。 */
export function observationPolicySettings(settings: ObservationRuntimeSettings): {
  petObservationEnabled: boolean;
  petObservationIntervalSec: number;
  petObservationScreenshot: boolean;
  petCloudVision: boolean;
} {
  return {
    petObservationEnabled: settings.enabled,
    petObservationIntervalSec: normalizeObservationIntervalSec(settings.petObservationIntervalSec),
    petObservationScreenshot: settings.petObservationScreenshot === true,
    petCloudVision: settings.petCloudVision === true,
  };
}
