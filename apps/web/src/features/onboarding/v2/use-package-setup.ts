'use client';

import * as React from 'react';
import { inferModelCapabilities, PROVIDER_PRESETS } from '@wbfm/shared/constants';
import { API } from '@/lib/api/endpoints';
import { apiPost, apiPut } from '@/lib/api/client';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useCapabilityActions } from '@/features/capability-center';

export type SetupSource = 'cloud' | 'local' | 'demo';
export type SetupStepId = 'connect' | 'defaults' | 'voice' | 'companion';
export type SetupStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface SetupStep {
  id: SetupStepId;
  status: SetupStepStatus;
  detail?: string;
}

export interface CloudQuickInput {
  /** 厂商预设 id，或 '__custom__' 表示自定义厂商 */
  presetId: string;
  apiKey: string;
  customName: string;
  customBaseUrl: string;
  customModelId: string;
}

export const CUSTOM_PRESET_ID = '__custom__';

export const INITIAL_SETUP_STEPS: SetupStep[] = [
  { id: 'connect', status: 'pending' },
  { id: 'defaults', status: 'pending' },
  { id: 'voice', status: 'pending' },
  { id: 'companion', status: 'pending' },
];

export interface SetupRunInput {
  source: SetupSource;
  cloud?: CloudQuickInput;
  localProviderId?: string | null;
}

function isConflictError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const message = error instanceof Error ? error.message : '';
  return code === 'CONFLICT' || /已存在/.test(message);
}

/**
 * v7.14 首启傻瓜包编排：连接 AI → 绑定默认模型 → 准备声音 → 应用桌面陪伴包。
 * 每步独立状态可重试；所有写配置动作统一经服务端能力中心/既有 API，不直接改底层 KV。
 */
export function usePackageSetup() {
  const { t } = useI18n();
  const actions = useCapabilityActions();
  const actionRef = React.useRef(actions);
  actionRef.current = actions;
  const [steps, setSteps] = React.useState<SetupStep[]>(INITIAL_SETUP_STEPS);
  const [running, setRunning] = React.useState(false);
  const [done, setDone] = React.useState(false);

  const updateStep = React.useCallback(
    (id: SetupStepId, patch: Partial<SetupStep>) => {
      setSteps((prev) => prev.map((step) => (step.id === id ? { ...step, ...patch } : step)));
    },
    [],
  );

  const reset = React.useCallback(() => {
    setSteps(INITIAL_SETUP_STEPS);
    setRunning(false);
    setDone(false);
  }, []);

  const run = React.useCallback(
    async (input: SetupRunInput): Promise<boolean> => {
      setSteps(INITIAL_SETUP_STEPS);
      setDone(false);
      setRunning(true);
      const fail = (id: SetupStepId, error: unknown) => {
        updateStep(id, {
          status: 'failed',
          detail: errorText(error, t, { fallback: 'toast.saveFailed', withDetail: true }),
        });
        setRunning(false);
        return false;
      };

      // 1) 连接 AI
      updateStep('connect', { status: 'running' });
      try {
        if (input.source === 'cloud') {
          const cloud = input.cloud;
          if (!cloud) throw new Error(t('onboarding.v2.cloudKeyRequired'));
          const preset = PROVIDER_PRESETS.find((item) => item.id === cloud.presetId) ?? null;
          const isCustom = !preset;
          if (!cloud.apiKey.trim()) throw new Error(t('onboarding.v2.cloudKeyRequired'));
          const name = isCustom ? cloud.customName.trim() : preset.name;
          const baseUrl = isCustom ? cloud.customBaseUrl.trim() : preset.baseUrl;
          if (!name || !baseUrl) throw new Error(t('onboarding.v2.customRequired'));
          const provider = await apiPost<{ id: string }>(API.providers, {
            name,
            protocol: 'openai-compatible',
            baseUrl,
            apiKey: cloud.apiKey.trim(),
            enabled: true,
          });
          let count = 0;
          if (isCustom) {
            const modelId = cloud.customModelId.trim();
            if (modelId) {
              await apiPost(API.providerModels(provider.id), {
                modelId,
                capabilities: inferModelCapabilities(modelId),
              });
              count += 1;
            }
          } else {
            for (const model of preset.models) {
              try {
                await apiPost(API.providerModels(provider.id), {
                  modelId: model.modelId,
                  capabilities: model.capabilities,
                });
                count += 1;
              } catch (error) {
                if (!isConflictError(error)) throw error;
              }
            }
          }
          let detail = t('onboarding.v2.connectDetail', { name, count });
          try {
            await apiPost(API.providerTest(provider.id));
            detail += ` · ${t('onboarding.v2.connectTestOk')}`;
          } catch {
            detail += ` · ${t('onboarding.v2.connectTestWarn')}`;
          }
          updateStep('connect', { status: 'done', detail });
        } else if (input.source === 'local') {
          if (!input.localProviderId) throw new Error(t('onboarding.v2.localRequired'));
          updateStep('connect', { status: 'done', detail: 'Ollama' });
        } else {
          await apiPut(API.settings, { demoModeEnabled: true });
          updateStep('connect', { status: 'done', detail: t('onboarding.v2.demoReadyDetail') });
        }
      } catch (error) {
        return fail('connect', error);
      }

      // 2) 绑定默认模型（chat 必须成功；embedding 可选，失败留给体检卡）
      updateStep('defaults', { status: 'running' });
      try {
        await apiPost(API.capabilityRepair, {
          capabilityId: 'chat',
          action: 'bind-default-model',
        });
        let detail = t('onboarding.v2.defaultsDetail');
        try {
          await apiPost(API.capabilityRepair, {
            capabilityId: 'embedding',
            action: 'add-embedding-model',
          });
          detail += ` · ${t('onboarding.v2.defaultsEmbeddingOk')}`;
        } catch {
          detail += ` · ${t('onboarding.v2.defaultsEmbeddingLater')}`;
        }
        updateStep('defaults', { status: 'done', detail });
      } catch (error) {
        actionRef.current.refresh();
        return fail('defaults', error);
      }

      // 3) 准备声音：后台启动离线语音包下载（失败不阻断，在线音色兜底）
      updateStep('voice', { status: 'running' });
      try {
        await apiPost(API.capabilityRepair, {
          capabilityId: 'tts',
          action: 'start-offline-voice-pack',
        });
        updateStep('voice', { status: 'done', detail: t('onboarding.v2.voiceDetail') });
      } catch {
        updateStep('voice', { status: 'done', detail: t('onboarding.v2.voiceSkipped') });
      }

      // 4) 应用桌面陪伴包 + 打开桌宠（桌面端）
      updateStep('companion', { status: 'running' });
      try {
        await apiPost(API.capabilityPackApply, { packId: 'desktop-companion' });
        try {
          await apiPost(API.capabilityRepair, { capabilityId: 'pet', action: 'open-pet-window' });
        } catch {
          // 打开桌宠动作失败不阻断陪伴包应用
        }
        const bridge = (await import('@/features/pet/bridge')).getPetBridge();
        if (bridge) {
          try {
            await Promise.resolve(bridge.open());
          } catch {
            // 主进程拒绝打开不阻断向导完成
          }
        }
        updateStep('companion', { status: 'done', detail: t('onboarding.v2.companionDetail') });
      } catch (error) {
        actionRef.current.refresh();
        return fail('companion', error);
      }

      actionRef.current.refresh();
      setDone(true);
      setRunning(false);
      return true;
    },
    [t, updateStep],
  );

  return { steps, running, done, run, reset };
}
