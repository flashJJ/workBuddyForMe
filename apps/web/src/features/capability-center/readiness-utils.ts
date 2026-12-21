import type { MessageKey } from '@wbfm/shared/i18n';
import {
  findReadiness,
  type CapabilityId,
  type CapabilityPackId,
  type CapabilityReadinessEntry,
  type CapabilityReadinessResponse,
  type FixActionId,
  type ReadinessStatus,
} from '@wbfm/shared/capabilities';

export function capabilityLabelKey(id: CapabilityId): MessageKey {
  return `capabilityCenter.capabilities.${id}.label` as MessageKey;
}

/**
 * 触发首启向导（与 onboarding 宿主约定的窗口事件）。
 * 用事件解耦，避免 capability-center 反向依赖 onboarding feature 形成循环。
 */
export function openOnboardingWizard(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('onboarding:open'));
}

export function capabilityDescriptionKey(id: CapabilityId): MessageKey {
  return `capabilityCenter.capabilities.${id}.description` as MessageKey;
}

const PACK_KEY: Record<CapabilityPackId, string> = {
  'desktop-companion': 'desktopCompanion',
  'offline-voice': 'offlineVoice',
  workbench: 'workbench',
};

export function packLabelKey(id: CapabilityPackId): MessageKey {
  return `capabilityCenter.packs.${PACK_KEY[id]}.label` as MessageKey;
}

export function packDescriptionKey(id: CapabilityPackId): MessageKey {
  return `capabilityCenter.packs.${PACK_KEY[id]}.description` as MessageKey;
}

const FIX_KEY: Record<FixActionId, string> = {
  'bind-default-model': 'bindDefaultModel',
  'open-onboarding': 'openOnboarding',
  'add-embedding-model': 'addEmbeddingModel',
  'switch-tts-to-edge': 'switchTtsToEdge',
  'enable-voice-quickstart': 'enableVoiceQuickstart',
  'start-offline-voice-pack': 'startOfflineVoicePack',
  'apply-companion-pack': 'applyCompanionPack',
  'open-pet-window': 'openPetWindow',
};

export function fixLabelKey(action: FixActionId): MessageKey {
  return `capabilityCenter.fixes.${FIX_KEY[action]}` as MessageKey;
}

export function statusLabelKey(status: ReadinessStatus): MessageKey {
  return `capabilityCenter.ui.status.${status}` as MessageKey;
}

export function reasonKey(entry: CapabilityReadinessEntry): MessageKey | null {
  return entry.reasonKey ? (entry.reasonKey as MessageKey) : null;
}

export function findEntry(
  readiness: CapabilityReadinessResponse | null | undefined,
  id: CapabilityId,
): CapabilityReadinessEntry | undefined {
  if (!readiness || !Array.isArray(readiness.capabilities)) return undefined;
  return findReadiness(readiness, id);
}

/** 必需且需要处理的能力（blocked/degraded），可选能力不催促 */
export function actionableEntries(
  readiness: CapabilityReadinessResponse | null | undefined,
): CapabilityReadinessEntry[] {
  if (!readiness || !Array.isArray(readiness.capabilities)) return [];
  return readiness.capabilities.filter(
    (entry) => !entry.optional && (entry.status === 'blocked' || entry.status === 'degraded'),
  );
}
