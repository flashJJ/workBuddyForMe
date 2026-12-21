import { defineCapability, target, voiceKey, type CapabilitySpec } from './types';

/**
 * v7.14：核心能力定义（对话/向量/语音/形象/桌宠）。
 * 书写顺序固定：id → label/description → optional → enabledBy → managedFields →
 * packTargets → dependsOn → fixActions → introducedIn（门禁脚本按此分块校验字段归属）。
 */
export const CORE_CAPABILITIES: readonly CapabilitySpec[] = [
  defineCapability({
    id: 'chat',
    labelKey: 'capabilityCenter.capabilities.chat.label',
    descriptionKey: 'capabilityCenter.capabilities.chat.description',
    optional: false,
    dependsOn: [],
    fixActions: ['bind-default-model', 'open-onboarding'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'embedding',
    labelKey: 'capabilityCenter.capabilities.embedding.label',
    descriptionKey: 'capabilityCenter.capabilities.embedding.description',
    optional: true,
    dependsOn: [],
    fixActions: ['add-embedding-model'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'tts',
    labelKey: 'capabilityCenter.capabilities.tts.label',
    descriptionKey: 'capabilityCenter.capabilities.tts.description',
    optional: false,
    enabledBy: { mode: 'all', fields: [voiceKey('ttsEnabled')] },
    managedFields: [voiceKey('ttsEngine'), voiceKey('ttsModel')],
    packTargets: {
      'desktop-companion': [
        target(voiceKey('ttsEnabled'), true),
        target(voiceKey('ttsEngine'), 'edge'),
      ],
      'offline-voice': [
        target(voiceKey('ttsEngine'), 'sherpa_onnx'),
        target(voiceKey('ttsModel'), 'melo'),
        target(voiceKey('ttsEnabled'), true),
      ],
    },
    dependsOn: [],
    fixActions: ['switch-tts-to-edge', 'enable-voice-quickstart', 'start-offline-voice-pack'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'asr',
    labelKey: 'capabilityCenter.capabilities.asr.label',
    descriptionKey: 'capabilityCenter.capabilities.asr.description',
    optional: false,
    enabledBy: { mode: 'all', fields: [voiceKey('asrEnabled')] },
    managedFields: [voiceKey('asrEngine'), voiceKey('inputMode')],
    packTargets: {
      'desktop-companion': [
        target(voiceKey('asrEnabled'), true),
        target(voiceKey('inputMode'), 'vad'),
      ],
      'offline-voice': [
        target(voiceKey('asrEngine'), 'sherpa_onnx'),
        target(voiceKey('asrEnabled'), true),
      ],
    },
    dependsOn: [],
    fixActions: ['start-offline-voice-pack', 'enable-voice-quickstart'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'avatar',
    labelKey: 'capabilityCenter.capabilities.avatar.label',
    descriptionKey: 'capabilityCenter.capabilities.avatar.description',
    optional: false,
    enabledBy: { mode: 'all', fields: [voiceKey('avatarEnabled')] },
    packTargets: {
      'desktop-companion': [target(voiceKey('avatarEnabled'), true)],
    },
    dependsOn: ['chat'],
    fixActions: ['bind-default-model', 'open-onboarding'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'pet',
    labelKey: 'capabilityCenter.capabilities.pet.label',
    descriptionKey: 'capabilityCenter.capabilities.pet.description',
    optional: false,
    enabledBy: { mode: 'all', fields: [voiceKey('petEnabled')] },
    packTargets: {
      'desktop-companion': [target(voiceKey('petEnabled'), true)],
    },
    dependsOn: [],
    fixActions: ['open-pet-window', 'apply-companion-pack'],
    introducedIn: '7.14.0',
  }),
];
