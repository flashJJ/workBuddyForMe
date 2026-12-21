import type { FixActionSpec } from './types';

/**
 * v7.14：一键修复动作注册表（唯一真源）。
 * UI/API 不得自造 action 字符串；服务端执行前校验 action 存在且适用于当前能力。
 * executor=client 的动作由服务端返回 clientAction，前端执行（打开向导 / 打开桌宠窗）。
 */
export const FIX_ACTIONS: readonly FixActionSpec[] = [
  {
    id: 'bind-default-model',
    labelKey: 'capabilityCenter.fixes.bindDefaultModel',
    targets: ['chat', 'avatar', 'memory', 'self', 'script', 'proactive'],
    executor: 'server',
  },
  {
    id: 'open-onboarding',
    labelKey: 'capabilityCenter.fixes.openOnboarding',
    targets: ['chat', 'avatar', 'memory', 'self', 'script', 'proactive', 'search', 'mcp'],
    executor: 'client',
  },
  {
    id: 'add-embedding-model',
    labelKey: 'capabilityCenter.fixes.addEmbeddingModel',
    targets: ['embedding', 'memory'],
    executor: 'server',
  },
  {
    id: 'switch-tts-to-edge',
    labelKey: 'capabilityCenter.fixes.switchTtsToEdge',
    targets: ['tts'],
    executor: 'server',
  },
  {
    id: 'enable-voice-quickstart',
    labelKey: 'capabilityCenter.fixes.enableVoiceQuickstart',
    targets: ['tts', 'asr'],
    executor: 'server',
  },
  {
    id: 'start-offline-voice-pack',
    labelKey: 'capabilityCenter.fixes.startOfflineVoicePack',
    targets: ['tts', 'asr'],
    executor: 'server',
  },
  {
    id: 'apply-companion-pack',
    labelKey: 'capabilityCenter.fixes.applyCompanionPack',
    targets: ['pet', 'memory', 'self', 'proactive'],
    executor: 'server',
  },
  {
    id: 'open-pet-window',
    labelKey: 'capabilityCenter.fixes.openPetWindow',
    targets: ['pet'],
    executor: 'client',
  },
];

const FIX_ACTION_MAP = new Map(FIX_ACTIONS.map((action) => [action.id, action]));

export function getFixActionSpec(id: string): FixActionSpec | undefined {
  return FIX_ACTION_MAP.get(id as FixActionSpec['id']);
}
