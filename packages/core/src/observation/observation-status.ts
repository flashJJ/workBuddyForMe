import {
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  classifyVisionProvider,
  type ObservationModelStatus,
  type ObservationRuntimeStatus,
} from '@wbfm/shared/schemas';

type ProviderRepository = ReturnType<typeof createProviderRepository>;
type ModelRepository = ReturnType<typeof createModelRepository>;

/** 本地优先选择视觉模型：本地（Ollama/本地兼容服务）优先，其次云端；同组优先系统默认模型。 */
function resolveModelStatus(
  providerRepo: ProviderRepository,
  modelRepo: ModelRepository,
  defaultModelId: string | null,
): ObservationModelStatus {
  const enabled = new Map(
    providerRepo.list().filter((provider) => provider.enabled).map((provider) => [provider.id, provider]),
  );
  const candidates = modelRepo
    .listByCapability('vision')
    .filter((model) => enabled.has(model.providerId))
    .map((model) => {
      const provider = enabled.get(model.providerId)!;
      return {
        model,
        provider,
        kind: classifyVisionProvider({ type: provider.protocol, baseUrl: provider.baseUrl }),
      };
    });
  const locals = candidates.filter((item) => item.kind === 'local');
  const clouds = candidates.filter((item) => item.kind === 'cloud');
  const pick =
    locals.find((item) => item.model.id === defaultModelId) ??
    locals[0] ??
    clouds.find((item) => item.model.id === defaultModelId) ??
    clouds[0];
  if (!pick) return { provider: 'none' };
  return {
    provider: pick.kind,
    modelId: pick.model.id,
    modelName: pick.model.displayName || pick.model.modelId,
    providerName: pick.provider.name,
  };
}

/** v7.70 ARC-04：观察运行态摘要（仅模型/权限/运行态，不返回 baseUrl、密钥或原始错误） */
export function getObservationRuntimeStatus(db: DatabaseInstance): ObservationRuntimeStatus {
  const providerRepo = createProviderRepository(db);
  const modelRepo = createModelRepository(db);
  const appSettings = createSettingsRepository(db).getJson<{ defaultChatModelId?: string | null }>(
    'app-settings',
    {},
  );
  const model = resolveModelStatus(providerRepo, modelRepo, appSettings.defaultChatModelId ?? null);
  return { ...DEFAULT_OBSERVATION_RUNTIME_STATUS, model };
}
