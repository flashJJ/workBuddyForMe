import { FIX_ACTIONS } from './fix-actions';
import { CAPABILITIES, CAPABILITY_MANIFEST_VERSION, requireCapabilitySpec } from './manifest';
import type {
  CapabilityFix,
  CapabilityId,
  CapabilityReadinessEntry,
  CapabilityReadinessResult,
  CapabilityReadinessSnapshot,
  CapabilitySettingsView,
  CapabilitySpec,
  FixActionId,
  SettingBinding,
} from './types';

/** 缺省视为开启的字段（与 schema 注释「缺省视为 true」一致） */
const DEFAULT_ON_KEYS = new Set([
  'eventsEnabled',
  'selfMemoryEnabled',
  'selfReflectEnabled',
  'selfIdleExpressionEnabled',
  'memoryWorkspaceEnabled',
]);

function bindingValue(settings: CapabilitySettingsView, binding: SettingBinding): unknown {
  const domain = binding.domain === 'app' ? settings.app : settings.voice;
  return domain[binding.key];
}

function switchOn(value: unknown, key: string): boolean {
  if (typeof value === 'boolean') return value;
  return value === undefined && DEFAULT_ON_KEYS.has(key);
}

function ruleEnabled(spec: CapabilitySpec, settings: CapabilitySettingsView): boolean {
  const rule = spec.enabledBy;
  if (!rule) return true;
  const values = rule.fields.map((field) => switchOn(bindingValue(settings, field), field.key));
  return rule.mode === 'all' ? values.every(Boolean) : values.some(Boolean);
}

function fixFor(spec: CapabilitySpec, action: FixActionId): CapabilityFix | undefined {
  if (!spec.fixActions.includes(action)) return undefined;
  const definition = FIX_ACTIONS.find((item) => item.id === action);
  if (!definition) return undefined;
  return { action: definition.id, labelKey: definition.labelKey, executor: definition.executor };
}

function pickFix(spec: CapabilitySpec, preferred: readonly (FixActionId | undefined)[]): CapabilityFix | undefined {
  for (const action of preferred) {
    if (!action) continue;
    const fix = fixFor(spec, action);
    if (fix) return fix;
  }
  const first = spec.fixActions[0];
  return first ? fixFor(spec, first) : undefined;
}

function entry(
  spec: CapabilitySpec,
  status: CapabilityReadinessEntry['status'],
  extra: Partial<CapabilityReadinessEntry> = {},
): CapabilityReadinessEntry {
  return { id: spec.id, status, optional: spec.optional, ...extra };
}

/**
 * 纯函数：按实时快照计算各能力就绪状态与下一步修复动作。
 * 运行期一律按能力语义计算（不缓存布尔），配置改动后重新评估即可。
 */
export function evaluateCapabilityReadiness(snapshot: CapabilityReadinessSnapshot): CapabilityReadinessResult {
  const { settings, signals } = snapshot;
  const results = new Map<CapabilityId, CapabilityReadinessEntry>();
  const evaluating = new Set<CapabilityId>();

  const evaluate = (spec: CapabilitySpec): CapabilityReadinessEntry => {
    const cached = results.get(spec.id);
    if (cached) return cached;
    if (evaluating.has(spec.id)) throw new Error(`能力依赖存在环：${spec.id}`);
    evaluating.add(spec.id);
    const computed = compute(spec);
    evaluating.delete(spec.id);
    results.set(spec.id, computed);
    return computed;
  };

  const compute = (spec: CapabilitySpec): CapabilityReadinessEntry => {
    if (spec.enabledBy && !ruleEnabled(spec, settings)) {
      return entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.disabled' });
    }
    let chatBlocked: CapabilityReadinessEntry | null = null;
    for (const depId of spec.dependsOn) {
      const dep = evaluate(requireCapabilitySpec(depId));
      if (depId === 'chat' && dep.status === 'blocked') chatBlocked = dep;
    }
    const chatFixPreferred = (fallback: FixActionId[]): (FixActionId | undefined)[] => [
      chatBlocked?.fix?.action,
      ...fallback,
    ];

    switch (spec.id) {
      case 'chat':
        if (signals.chatModelReady) return entry(spec, 'ready');
        if (signals.hasUsableChatModel) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.chat.defaultUnbound',
            fix: fixFor(spec, 'bind-default-model'),
          });
        }
        return entry(spec, 'blocked', {
          reasonKey: 'capabilityCenter.reasons.chat.noModel',
          fix: fixFor(spec, 'open-onboarding'),
        });

      case 'embedding':
        if (signals.embeddingModelReady) return entry(spec, 'ready');
        return entry(spec, 'degraded', {
          reasonKey: signals.hasUsableEmbeddingModel
            ? 'capabilityCenter.reasons.embedding.defaultUnbound'
            : 'capabilityCenter.reasons.embedding.missing',
          fix: fixFor(spec, 'add-embedding-model'),
        });

      case 'tts': {
        const engine = typeof settings.voice.ttsEngine === 'string' ? settings.voice.ttsEngine : 'sherpa_onnx';
        if (engine === 'none') {
          return entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.engineOff' });
        }
        if (engine === 'edge') return entry(spec, 'ready');
        if (engine === 'tencent') {
          return signals.onlineTtsReady
            ? entry(spec, 'ready')
            : entry(spec, 'degraded', {
                reasonKey: 'capabilityCenter.reasons.tts.cloudMissing',
                fix: fixFor(spec, 'switch-tts-to-edge'),
              });
        }
        if (signals.localTtsReady) return entry(spec, 'ready');
        return entry(spec, 'degraded', {
          reasonKey: 'capabilityCenter.reasons.tts.localMissing',
          fix: fixFor(spec, 'start-offline-voice-pack'),
        });
      }

      case 'asr': {
        const engine = typeof settings.voice.asrEngine === 'string' ? settings.voice.asrEngine : 'sherpa_onnx';
        if (engine === 'none') {
          return entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.engineOff' });
        }
        if (signals.localAsrReady) return entry(spec, 'ready');
        return entry(spec, 'blocked', {
          reasonKey: 'capabilityCenter.reasons.asr.localMissing',
          fix: fixFor(spec, 'start-offline-voice-pack'),
        });
      }

      case 'avatar':
        if (chatBlocked) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.dependsOnChat',
            reasonParams: { capability: 'chat' },
            fix: pickFix(spec, chatFixPreferred(['bind-default-model', 'open-onboarding'])),
          });
        }
        return entry(spec, 'ready');

      case 'pet':
        if (!signals.desktopBridge) {
          return entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.pet.desktopOnly' });
        }
        if (signals.petWindowOpen === false) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.pet.windowClosed',
            fix: fixFor(spec, 'open-pet-window'),
          });
        }
        return entry(spec, 'ready');

      case 'memory':
        if (chatBlocked) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.dependsOnChat',
            reasonParams: { capability: 'chat' },
            fix: pickFix(spec, chatFixPreferred(['bind-default-model', 'open-onboarding'])),
          });
        }
        if (!signals.embeddingModelReady) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.memory.needsEmbedding',
            fix: fixFor(spec, 'add-embedding-model'),
          });
        }
        return entry(spec, 'ready');

      case 'self':
        if (chatBlocked) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.dependsOnChat',
            reasonParams: { capability: 'chat' },
            fix: pickFix(spec, chatFixPreferred(['bind-default-model', 'open-onboarding'])),
          });
        }
        return entry(spec, 'ready');

      case 'script':
        if (chatBlocked) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.script.localTheaterOnly',
            fix: pickFix(spec, chatFixPreferred(['bind-default-model', 'open-onboarding'])),
          });
        }
        return entry(spec, 'ready');

      case 'proactive':
        if (chatBlocked) {
          return entry(spec, 'degraded', {
            reasonKey: 'capabilityCenter.reasons.dependsOnChat',
            reasonParams: { capability: 'chat' },
            fix: pickFix(spec, chatFixPreferred(['bind-default-model', 'open-onboarding'])),
          });
        }
        return entry(spec, 'ready');

      case 'search':
        return signals.searchReady
          ? entry(spec, 'ready')
          : entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.search.notConfigured' });

      case 'mcp':
        return signals.mcpServerCount > 0
          ? entry(spec, 'ready')
          : entry(spec, 'off', { reasonKey: 'capabilityCenter.reasons.mcp.notConfigured' });
    }
  };

  const capabilities = CAPABILITIES.map((spec) => evaluate(spec));
  return {
    manifestVersion: CAPABILITY_MANIFEST_VERSION,
    capabilities,
    blocked: capabilities.filter((item) => item.status === 'blocked').map((item) => item.id),
    degraded: capabilities.filter((item) => item.status === 'degraded').map((item) => item.id),
    generatedAt: snapshot.generatedAt ?? Date.now(),
  };
}

export function findReadiness(
  result: CapabilityReadinessResult,
  id: CapabilityId,
): CapabilityReadinessEntry | undefined {
  return result.capabilities.find((item) => item.id === id);
}

/** 还需处理的能力（必需且非 ready，排除 off） */
export function actionableCapabilities(result: CapabilityReadinessResult): CapabilityReadinessEntry[] {
  return result.capabilities.filter(
    (item) => !item.optional && (item.status === 'blocked' || item.status === 'degraded'),
  );
}
