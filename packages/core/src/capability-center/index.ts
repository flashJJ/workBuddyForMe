/** v7.14 能力中心（就绪采集/傻瓜包/一键修复的唯一写入通道） */
export {
  createCapabilityCenterService,
  type ApplyPackInput,
  type CapabilityCenterOptions,
  type CapabilityCenterService,
  type ReadinessQuery,
  type RepairCapabilityInput,
} from './service';
export { collectReadinessSnapshot, type CollectSnapshotInput, type ClientReadinessSignals, type VoiceReadinessSignals } from './snapshot';
export { executeRepairAction, assertFixActionAllowed, type RepairDeps, type RepairInput } from './repair';
export type { CapabilityReadinessResponse } from '@wbfm/shared/capabilities';
export {
  CAPABILITY_PACKS_KEY,
  sanitizePacksState,
  readPacksState,
  writePacksState,
} from './packs-store';
