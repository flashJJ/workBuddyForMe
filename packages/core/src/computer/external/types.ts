import type {
  ObservationContext,
  ObservationSettings,
  SpatialRect,
} from '@wbfm/shared/schemas';
import type { McpCallOptions, McpToolCallOutcome } from '../../mcp/call/result';

/** v7.9 Task 3：外部只读 provider 的统一边界类型（不新增第二套 target registry/策略）。 */
export type ExternalObservationProvider = 'tools3000' | 'external:windows-mcp';

export interface ExternalMcpChannel {
  listTools(serverName: string): Promise<Array<{ name: string }>>;
  callTool(
    name: string,
    args: unknown,
    timeoutMs: number,
    options?: McpCallOptions,
  ): Promise<McpToolCallOutcome>;
}

export interface ExternalObservationOptions {
  signal?: AbortSignal;
  mode?: 'user_once' | 'scheduled';
  settings?: ObservationSettings;
  context?: ObservationContext;
}

export interface ExternalObservationCandidate {
  provider: ExternalObservationProvider;
  /** provider 内部原始引用摘要（不落原始标题/句柄/路径）。 */
  rawRef: string;
  label: string;
  detail: string;
  kind: 'file' | 'button' | 'text' | 'point' | 'window' | 'region' | 'unknown';
  windowTitleDigest?: string;
  /** Windows-MCP Snapshot 只提供中心点坐标，不虚构矩形。 */
  center?: { x: number; y: number; space: 'physicalGlobal' };
  rect: SpatialRect | null;
  verificationState: 'unlocated' | 'unverified';
  actionable: false;
  unlocated: boolean;
  confidence: number;
}

export type ExternalObservationFailureReason =
  | 'disabled'
  | 'not-installed'
  | 'whitelist-violation'
  | 'invalid-response'
  | 'invalid-query'
  | 'timeout'
  | 'cancelled'
  | 'channel-unavailable'
  | 'observation-denied'
  | 'empty'
  | 'context-mismatch'
  | 'not-authorized';

export interface ExternalObservationAudit {
  provider: ExternalObservationProvider;
  result: 'success' | 'empty' | 'unavailable' | 'invalid';
  reason?: string;
  candidateCount: number;
  filteredCount: number;
  truncated?: boolean;
}

export type ExternalObservationResult =
  | {
      provider: ExternalObservationProvider;
      status: 'unique';
      candidate: ExternalObservationCandidate;
      candidates: [ExternalObservationCandidate];
      audit: ExternalObservationAudit;
    }
  | {
      provider: ExternalObservationProvider;
      status: 'needs_confirmation';
      reason: string;
      candidates: ExternalObservationCandidate[];
      audit: ExternalObservationAudit;
    }
  | {
      provider: ExternalObservationProvider;
      status: 'unlocated';
      candidates: ExternalObservationCandidate[];
      audit: ExternalObservationAudit;
    }
  | {
      provider: ExternalObservationProvider;
      status: 'unavailable';
      reason: ExternalObservationFailureReason;
      candidates: [];
      audit: ExternalObservationAudit;
    };

export function externalAudit(
  provider: ExternalObservationProvider,
  result: ExternalObservationAudit['result'],
  candidateCount: number,
  extra: { reason?: string; filteredCount?: number; truncated?: boolean } = {},
): ExternalObservationAudit {
  return {
    provider,
    result,
    candidateCount,
    filteredCount: extra.filteredCount ?? 0,
    ...(extra.reason ? { reason: extra.reason } : {}),
    ...(extra.truncated !== undefined ? { truncated: extra.truncated } : {}),
  };
}

export function unavailableResult(
  provider: ExternalObservationProvider,
  reason: ExternalObservationFailureReason,
  options: { filteredCount?: number; auditReason?: string } = {},
): ExternalObservationResult {
  return {
    provider,
    status: 'unavailable',
    reason,
    candidates: [],
    audit: externalAudit(provider, 'unavailable', 0, {
      reason: options.auditReason ?? reason,
      ...(options.filteredCount !== undefined ? { filteredCount: options.filteredCount } : {}),
    }),
  };
}
