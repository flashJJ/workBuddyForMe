/**
 * v7.67 M2：观察专用视觉模型解析（本地优先，不改变 resolveVisionTarget 的 OCR 既有行为）。
 * 选择顺序：本地 vision 模型（同组优先系统默认模型）→ 云端 vision 模型（同组优先默认）→ null。
 */
import type { ChatProvider } from '@wbfm/ai';
import type { ProviderModel } from '@wbfm/shared/types';
import type { ProviderRecord } from '@wbfm/database';
import {
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { classifyVisionProvider } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/service-deps';
import { buildProvider } from '../services/provider/provider-adapter';

export interface ObservationVisionCandidate {
  model: ProviderModel;
  provider: ProviderRecord;
  kind: 'local' | 'cloud';
}

export interface ObservationVisionTarget {
  provider: ChatProvider;
  model: ProviderModel;
  kind: 'local' | 'cloud';
  providerId: string;
}

/** 纯函数：本地优先 + 同组默认模型优先；无法判定时归 cloud（保守）。 */
export function selectObservationVisionTarget(
  candidates: readonly ObservationVisionCandidate[],
  defaultModelId: string | null,
): ObservationVisionCandidate | null {
  const locals = candidates.filter((item) => item.kind === 'local');
  const clouds = candidates.filter((item) => item.kind === 'cloud');
  return locals.find((item) => item.model.id === defaultModelId) ?? locals[0] ??
    clouds.find((item) => item.model.id === defaultModelId) ?? clouds[0] ?? null;
}

export function resolveObservationVisionTarget(
  deps: Pick<ServiceDeps, 'db' | 'cipher'>,
): ObservationVisionTarget | null {
  const providers = createProviderRepository(deps.db).list();
  const enabled = new Map(
    providers.filter((provider) => provider.enabled).map((provider) => [provider.id, provider]),
  );
  if (enabled.size === 0) return null;

  const models = createModelRepository(deps.db).listByCapability('vision');
  const candidates: ObservationVisionCandidate[] = [];
  for (const model of models) {
    const provider = enabled.get(model.providerId);
    if (!provider) continue;
    candidates.push({
      model,
      provider,
      kind: classifyVisionProvider({ type: provider.protocol, baseUrl: provider.baseUrl }),
    });
  }
  const appSettings = createSettingsRepository(deps.db).getJson<{
    defaultChatModelId?: string | null;
  }>('app-settings', {});
  const picked = selectObservationVisionTarget(candidates, appSettings.defaultChatModelId ?? null);
  if (!picked) return null;
  return {
    provider: buildProvider(deps.db, deps.cipher, picked.provider),
    model: picked.model,
    kind: picked.kind,
    providerId: picked.provider.id,
  };
}
