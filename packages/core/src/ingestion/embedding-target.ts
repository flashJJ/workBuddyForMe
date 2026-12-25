import type { ChatProvider } from '@wbfm/ai';
import type { ProviderModel } from '@wbfm/shared/types';
import {
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
} from '@wbfm/database';
import type { ServiceDeps } from '../services/base/service-deps';
import { buildProvider } from '../services/provider/provider-adapter';

const SETTINGS_KEY = 'app-settings';

export interface ResolvedEmbeddingTarget {
  provider: ChatProvider;
  model: ProviderModel;
}

/** 解析 embedding 模型：取设置中的默认模型，须具备 embedding 能力；未配置返回 null */
export function resolveEmbeddingTarget(
  { db, cipher }: ServiceDeps,
): ResolvedEmbeddingTarget | null {
  const settings = createSettingsRepository(db);
  const appSettings = settings.getJson<{ defaultEmbeddingModelId?: string | null }>(
    SETTINGS_KEY,
    {},
  );
  const modelId = appSettings.defaultEmbeddingModelId ?? null;
  const models = createModelRepository(db);
  const providers = createProviderRepository(db);
  const usable = (model: ProviderModel | null): model is ProviderModel => {
    if (!model || !model.capabilities.includes('embedding')) return false;
    const provider = providers.get(model.providerId);
    return Boolean(provider?.enabled);
  };

  // v7.14 自愈：默认值缺失/悬空时回退第一个启用供应商下的 embedding 模型
  let model = modelId ? models.findById(modelId) : null;
  if (!usable(model)) {
    model = models.listByCapability('embedding').find((candidate) => usable(candidate)) ?? null;
  }
  if (!model) return null;

  const providerRecord = providers.get(model.providerId);
  if (!providerRecord || !providerRecord.enabled) return null;

  return { provider: buildProvider(db, cipher, providerRecord), model };
}
