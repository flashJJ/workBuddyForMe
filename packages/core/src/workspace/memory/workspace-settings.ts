import { createSettingsRepository } from '@wbfm/database';
import {
  MEMORY_WORKSPACE_DAILY_TOKEN_BUDGET,
  MEMORY_WORKSPACE_DASHBOARD_MAX_TOKENS,
  MEMORY_WORKSPACE_MAX_FILE_BYTES,
  MEMORY_WORKSPACE_MAX_FILES,
  MEMORY_WORKSPACE_MAX_TOTAL_BYTES,
  MEMORY_WORKSPACE_RECALL_MAX_TOKENS,
  MEMORY_WORKSPACE_REVISION_RETENTION,
  MEMORY_WORKSPACE_T1_REVIEW_HOURS,
} from '@wbfm/shared/constants';
import type { AppSettings } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';

const SETTINGS_KEY = 'app-settings';

export interface MemoryWorkspaceSettings {
  enabled: boolean;
  dreamingEnabled: boolean;
  autoApproveT1: boolean;
  t1ReviewHours: number;
  dailyTokenBudget: number;
  dashboardMaxTokens: number;
  recallMaxTokens: number;
  /** v5.4：可配限额与版本保留 */
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFiles: number;
  revisionRetention: number;
}

/** v5.3：工作区设置（缺省开启；只读 settings JSON，避免构造完整设置服务）。 */
export function readMemoryWorkspaceSettings(
  deps: Pick<ServiceDeps, 'db'>,
): MemoryWorkspaceSettings {
  let raw: Partial<AppSettings> = {};
  try {
    raw = createSettingsRepository(deps.db).getJson<Partial<AppSettings>>(SETTINGS_KEY, {});
  } catch {
    // 损坏按默认值
  }
  return {
    enabled: raw.memoryWorkspaceEnabled !== false,
    dreamingEnabled: raw.memoryWorkspaceDreamingEnabled !== false,
    autoApproveT1: raw.memoryWorkspaceAutoApproveT1 !== false,
    t1ReviewHours: raw.memoryWorkspaceT1ReviewHours ?? MEMORY_WORKSPACE_T1_REVIEW_HOURS,
    dailyTokenBudget: raw.memoryWorkspaceDailyTokenBudget ?? MEMORY_WORKSPACE_DAILY_TOKEN_BUDGET,
    dashboardMaxTokens:
      raw.memoryWorkspaceDashboardMaxTokens ?? MEMORY_WORKSPACE_DASHBOARD_MAX_TOKENS,
    recallMaxTokens: raw.memoryWorkspaceRecallMaxTokens ?? MEMORY_WORKSPACE_RECALL_MAX_TOKENS,
    maxFileBytes: raw.memoryWorkspaceMaxFileBytes ?? MEMORY_WORKSPACE_MAX_FILE_BYTES,
    maxTotalBytes: raw.memoryWorkspaceMaxTotalBytes ?? MEMORY_WORKSPACE_MAX_TOTAL_BYTES,
    maxFiles: raw.memoryWorkspaceMaxFiles ?? MEMORY_WORKSPACE_MAX_FILES,
    revisionRetention:
      raw.memoryWorkspaceRevisionRetention ?? MEMORY_WORKSPACE_REVISION_RETENTION,
  };
}

export function isMemoryWorkspaceEnabled(deps: Pick<ServiceDeps, 'db'>): boolean {
  return readMemoryWorkspaceSettings(deps).enabled;
}
