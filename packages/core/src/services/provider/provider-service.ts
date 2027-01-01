import { ApiError } from '@wbfm/shared/errors';
import { type Provider, type ProviderConnectionResult } from '@wbfm/shared/types';
import {
  createModelRepository,
  createProviderRepository,
  type ProviderRecord,
} from '@wbfm/database';
import type { ProviderCreateInput, ProviderUpdateInput } from '@wbfm/shared/schemas';
import { maskSecret } from '../../secrets/cipher';
import { ProviderError, findVendorByBaseUrl, resolveVendorDiscovery } from '@wbfm/ai';
import type { ServiceDeps } from '../base/deps';
import { buildProvider, toApiError } from './provider-adapter';
import { probeFirstToken } from '../ollama/first-token-probe';
import { recordMilestone } from '../base/milestones';
import { clearDefaultModelReferences } from '../settings/model-reference-cleanup';

/** 首字延迟自检结果：measurable=false 表示该供应商尚无可用对话模型，无法自检 */
export interface FirstTokenProbeReport {
  measurable: boolean;
  ok: boolean;
  firstTokenMs: number | null;
  totalMs: number | null;
}

function toView(record: ProviderRecord, apiKeyMasked: string | null): Provider {
  return { ...record, apiKeyMasked };
}

export function createProviderService({ db, cipher }: ServiceDeps) {
  const repo = createProviderRepository(db);

  const decryptMasked = (record: ProviderRecord): Provider => {
    if (!record.hasApiKey) return toView(record, null);
    const row = repo.getRow(record.id);
    if (!row?.api_key_cipher) return toView(record, null);
    try {
      const plain = cipher.decrypt(row.api_key_cipher);
      return toView(record, plain ? maskSecret(plain) : null);
    } catch (error) {
      // 单条密文不可解（dev/打包密钥体系不同、数据根跨机迁移、密文损坏）时
      // 降级为「未配置密钥」而非拖垮整个列表；用户在设置中重新输入即可恢复。
      console.warn(
        `[provider] 供应商 ${record.name}(${record.id}) 的密钥无法解密，已降级显示，请重新输入 API Key：`,
        error instanceof Error ? error.message : error,
      );
      return toView(record, null);
    }
  };

  return {
    list(): Provider[] {
      return repo.list().map((record) => decryptMasked(record));
    },

    get(id: string): Provider {
      const record = repo.get(id);
      if (!record) throw ApiError.notFound('供应商', id);
      return decryptMasked(record);
    },

    create(input: ProviderCreateInput): Provider {
      const sortOrder =
        input.sortOrder ?? repo.list().reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1;
      const record = repo.create({
        name: input.name,
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        apiKeyCipher: input.apiKey ? cipher.encrypt(input.apiKey) : null,
        enabled: input.enabled ?? true,
        sortOrder,
      });
      // v2.4 M1 T7：有供应商（模型来源）即视为「模型就绪」里程碑
      recordMilestone(db, 'firstModelReadyAt');
      return toView(record, input.apiKey ? maskSecret(input.apiKey) : null);
    },

    update(id: string, input: ProviderUpdateInput): Provider {
      const existing = repo.get(id);
      if (!existing) throw ApiError.notFound('供应商', id);
      const record = repo.update(id, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.apiKey !== undefined && input.apiKey !== ''
          ? { apiKeyCipher: cipher.encrypt(input.apiKey) }
          : {}),
      })!;
      return decryptMasked(record);
    },

    delete(id: string): void {
      // v7.70 ARC-01：先收集模型 id，删除与默认模型引用清理同事务。
      db.transaction(() => {
        const modelIds = createModelRepository(db).listByProvider(id).map((model) => model.id);
        if (!repo.delete(id)) throw ApiError.notFound('供应商', id);
        clearDefaultModelReferences(db, modelIds);
      }).immediate();
    },

    /** 连接测试：/models 成功或首字探活成功 → verified；可达但无对话模型 → reachable_unverified */
    async testConnection(id: string, signal?: AbortSignal): Promise<ProviderConnectionResult> {
      const record = repo.get(id);
      if (!record) throw ApiError.notFound('供应商', id);
      const adapter = buildProvider(db, cipher, record);
      const vendor = findVendorByBaseUrl(record.baseUrl);
      const discovery = resolveVendorDiscovery(vendor);
      const chatModel = createModelRepository(db)
        .listByProvider(id)
        .find((item) => item.capabilities.includes('chat'));
      const manualHint =
        vendor?.modelIdHint ?? '该供应商不提供模型列表，请先在「模型管理」添加对话模型再测试。';

      // v2.17：厂商明确 manual-only（如方舟套餐）时直接走首字探活，不再把 /models 404 当失败
      if (discovery === 'manual-only') {
        if (!chatModel) {
          return {
            ok: false,
            status: 'reachable_unverified',
            checks: [{ step: 'chat-probe', ok: false, message: manualHint }],
            message: manualHint,
          };
        }
        const outcome = await probeFirstToken(db, cipher, record, chatModel.modelId);
        if (outcome.ok) {
          return {
            ok: true,
            status: 'verified',
            checks: [{ step: 'chat-probe', ok: true }],
            modelId: chatModel.modelId,
          };
        }
        throw new ApiError(
          'PROVIDER_ERROR',
          '连接失败：首字探活未通过，请检查 API Key、Model ID 与套餐权限',
        );
      }

      try {
        await adapter.testConnection(signal);
        return { ok: true, status: 'verified', checks: [{ step: 'models', ok: true }] };
      } catch (error) {
        // 火山方舟 Agent Plan / Coding Plan 等不提供 GET /models：有对话模型时改为流式首字探活
        if (error instanceof ProviderError && error.reason === 'models_unsupported') {
          const checks = [{ step: 'models' as const, ok: false, message: error.message }];
          if (chatModel) {
            const outcome = await probeFirstToken(db, cipher, record, chatModel.modelId);
            if (outcome.ok) {
              return {
                ok: true,
                status: 'verified',
                checks: [...checks, { step: 'chat-probe', ok: true }],
                modelId: chatModel.modelId,
              };
            }
          }
          return {
            ok: false,
            status: 'reachable_unverified',
            checks,
            message: error.message,
          };
        }
        toApiError(error);
      }
    },

    /** v2.4 M1 T5：首字延迟自检（只测该供应商；无对话模型时 measurable=false） */
    async firstTokenProbe(id: string): Promise<FirstTokenProbeReport> {
      const record = repo.get(id);
      if (!record) throw ApiError.notFound('供应商', id);
      const model = createModelRepository(db)
        .listByProvider(id)
        .find((item) => item.capabilities.includes('chat'));
      if (!model) return { measurable: false, ok: false, firstTokenMs: null, totalMs: null };
      const outcome = await probeFirstToken(db, cipher, record, model.modelId);
      return { measurable: true, ...outcome };
    },
  };
}

export type ProviderService = ReturnType<typeof createProviderService>;
