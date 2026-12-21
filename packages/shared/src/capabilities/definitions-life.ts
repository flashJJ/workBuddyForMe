import { appKey, defineCapability, target, voiceKey, type CapabilitySpec } from './types';

/**
 * v7.14：陪伴/工作台能力定义（记忆/自我/剧本/主动/搜索/MCP）。
 * 书写顺序同 definitions-core.ts，门禁脚本按分块解析。
 */
export const LIFE_CAPABILITIES: readonly CapabilitySpec[] = [
  defineCapability({
    id: 'memory',
    labelKey: 'capabilityCenter.capabilities.memory.label',
    descriptionKey: 'capabilityCenter.capabilities.memory.description',
    optional: false,
    enabledBy: {
      mode: 'any',
      fields: [appKey('selfMemoryEnabled'), appKey('memoryWorkspaceEnabled')],
    },
    managedFields: [appKey('memoryWorkspaceDreamingEnabled')],
    packTargets: {
      'desktop-companion': [
        target(appKey('selfMemoryEnabled'), true),
        target(appKey('memoryWorkspaceEnabled'), true),
        target(appKey('memoryWorkspaceDreamingEnabled'), true),
      ],
    },
    dependsOn: ['chat'],
    fixActions: ['bind-default-model', 'open-onboarding', 'add-embedding-model', 'apply-companion-pack'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'self',
    labelKey: 'capabilityCenter.capabilities.self.label',
    descriptionKey: 'capabilityCenter.capabilities.self.description',
    optional: false,
    enabledBy: {
      mode: 'any',
      fields: [
        appKey('selfMemoryEnabled'),
        appKey('selfReflectEnabled'),
        appKey('selfIdleExpressionEnabled'),
      ],
    },
    packTargets: {
      'desktop-companion': [
        target(appKey('selfMemoryEnabled'), true),
        target(appKey('selfReflectEnabled'), true),
        target(appKey('selfIdleExpressionEnabled'), true),
      ],
    },
    dependsOn: ['chat'],
    fixActions: ['bind-default-model', 'open-onboarding', 'apply-companion-pack'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'script',
    labelKey: 'capabilityCenter.capabilities.script.label',
    descriptionKey: 'capabilityCenter.capabilities.script.description',
    optional: false,
    enabledBy: { mode: 'all', fields: [appKey('eventsEnabled')] },
    packTargets: {
      'desktop-companion': [target(appKey('eventsEnabled'), true)],
    },
    dependsOn: ['chat'],
    fixActions: ['bind-default-model', 'open-onboarding'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'proactive',
    labelKey: 'capabilityCenter.capabilities.proactive.label',
    descriptionKey: 'capabilityCenter.capabilities.proactive.description',
    optional: false,
    enabledBy: {
      mode: 'any',
      fields: [voiceKey('proactiveEnabled'), appKey('selfInitiativeEnabled')],
    },
    packTargets: {
      'desktop-companion': [
        target(voiceKey('proactiveEnabled'), true),
        target(appKey('selfInitiativeEnabled'), true),
      ],
    },
    dependsOn: ['chat'],
    fixActions: ['bind-default-model', 'open-onboarding', 'apply-companion-pack'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'search',
    labelKey: 'capabilityCenter.capabilities.search.label',
    descriptionKey: 'capabilityCenter.capabilities.search.description',
    optional: true,
    dependsOn: [],
    fixActions: ['open-onboarding'],
    introducedIn: '7.14.0',
  }),
  defineCapability({
    id: 'mcp',
    labelKey: 'capabilityCenter.capabilities.mcp.label',
    descriptionKey: 'capabilityCenter.capabilities.mcp.description',
    optional: true,
    dependsOn: [],
    fixActions: ['open-onboarding'],
    introducedIn: '7.14.0',
  }),
];
