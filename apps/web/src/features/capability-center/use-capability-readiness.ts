'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CapabilityId,
  CapabilityPackId,
  CapabilityReadinessResponse,
  CapabilityRepairResult,
  FixActionId,
  PackApplyResult,
} from '@wbfm/shared/capabilities';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { apiGet, apiPost } from '@/lib/api/client';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { broadcastSettingsChanged } from '@/lib/hooks/provider';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { errorText } from '@/lib/i18n/resolve-error';
import { getPetBridge } from '@/features/pet/bridge';
import { openOnboardingWizard } from './readiness-utils';

interface PackApplyResponse {
  result: PackApplyResult;
  readiness: CapabilityReadinessResponse;
}

interface RepairResponse {
  result: CapabilityRepairResult;
  readiness: CapabilityReadinessResponse;
}

/** v7.14：能力就绪查询（自动携带桌面端标记，Web 端不催促桌宠） */
export function useCapabilityReadiness() {
  const [desktop, setDesktop] = React.useState(true);
  React.useEffect(() => {
    setDesktop(Boolean(getPetBridge()));
  }, []);
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.capabilityReadiness, desktop ? 'desktop' : 'web'] as const,
    queryFn: () =>
      apiGet<CapabilityReadinessResponse>(
        `${API.capabilityReadiness}?desktop=${desktop ? 1 : 0}`,
      ),
    staleTime: 10_000,
  });
}

/**
 * v7.14：傻瓜包应用与一键修复（统一失效缓存/跨窗口广播/客户端动作）。
 * 所有设置卡与空态共用这一封装，不允许各自拼修复请求。
 */
export function useCapabilityActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();

  const refresh = React.useCallback(() => {
    broadcastSettingsChanged();
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.capabilityReadiness });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.settings });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.voiceSettings });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.voiceModelStatus });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.providers });
    void qc.invalidateQueries({ queryKey: ['models'] });
  }, [qc]);

  const applyPackMutation = useMutation({
    mutationFn: (input: { packId: CapabilityPackId; force?: boolean }) =>
      apiPost<PackApplyResponse>(API.capabilityPackApply, input),
    onSuccess: () => {
      refresh();
      toast.success(t('capabilityCenter.ui.packAppliedToast'));
    },
    onError: (error) => {
      toast.error(
        t('capabilityCenter.ui.fixFailed', {
          message: errorText(error, t, { fallback: 'toast.saveFailed' }),
        }),
      );
    },
  });

  const repairMutation = useMutation({
    mutationFn: async (input: { capabilityId: CapabilityId; action: FixActionId }) => {
      const response = await apiPost<RepairResponse>(API.capabilityRepair, input);
      const clientAction = response.result?.clientAction;
      if (clientAction === 'open-onboarding') {
        openOnboardingWizard();
      } else if (clientAction === 'open-pet-window') {
        const bridge = getPetBridge();
        if (bridge) {
          try {
            await Promise.resolve(bridge.open());
          } catch {
            // 主进程拒绝打开不阻断修复结果
          }
        }
      }
      return response;
    },
    onSuccess: () => {
      refresh();
      toast.success(t('capabilityCenter.ui.fixDone'));
    },
    onError: (error) => {
      toast.error(
        t('capabilityCenter.ui.fixFailed', {
          message: errorText(error, t, { fallback: 'toast.saveFailed' }),
        }),
      );
    },
  });

  return {
    applyPack: (input: { packId: CapabilityPackId; force?: boolean }) =>
      applyPackMutation.mutateAsync(input),
    repair: (capabilityId: CapabilityId, action: FixActionId) =>
      repairMutation.mutateAsync({ capabilityId, action }),
    pending: applyPackMutation.isPending || repairMutation.isPending,
    applyPending: applyPackMutation.isPending,
    repairPending: repairMutation.isPending,
    refresh,
  };
}
