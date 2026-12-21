/** @域入口 capability-center：v7.14 就绪中心/一键体检/还差一步胶囊/离线语音卡 */
export { ReadyGate } from './ready-gate';
export { CapabilityHealthCard } from './health-card';
export { ReadinessPill } from './readiness-pill';
export { OfflineVoiceCard } from './offline-voice-card';
export { useCapabilityActions, useCapabilityReadiness } from './use-capability-readiness';
export {
  actionableEntries,
  capabilityDescriptionKey,
  capabilityLabelKey,
  findEntry,
  fixLabelKey,
  openOnboardingWizard,
  packDescriptionKey,
  packLabelKey,
  reasonKey,
  statusLabelKey,
} from './readiness-utils';
