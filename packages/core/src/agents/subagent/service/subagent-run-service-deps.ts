import type { DatabaseInstance } from '@wbfm/database';
import type { WorkSignal } from '@wbfm/shared';
import type { SubagentRunView } from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { ApprovalRegistry } from '../../../work-signal/approval-registry';
import type { SubagentProvider, SubagentProviderRegistry } from '../subagent-provider';
import type { CliSubagentProviderOptions } from '../../cli/cli-subagent-provider';
import type { AuditService } from '../../../governance/audit';
import type { DesktopRunControlRegistry } from '../../../services/action-tickets/run-control';

/** v2.11 外部代理运行服务依赖契约（从 subagent-run-service 拆出守行数门禁） */

export interface SubagentRunServiceDeps {
  db: DatabaseInstance;
  providers: SubagentProviderRegistry;
  approvals: ApprovalRegistry;
  workSignals: { ingestSubagent(signal: WorkSignal): void };
  sessionLog: {
    record(input: {
      scope: 'agent';
      scopeId: string;
      type: string;
      payload: unknown;
    }): unknown;
  };
  completions: { completeSubagent(run: SubagentRunView): void };
  settings: { get(): AppSettings };
  /** v2.13 M3：执行审计账本 */
  audit?: AuditService;
  /** 应用数据根目录（禁止作为 cwd） */
  dataRoot: string;
  /** v7.10 Task 5：统一 runControl（与 task/chat/flow 同一停止代际） */
  desktopRunControl?: DesktopRunControlRegistry;
  /** v7.10 Task 5：终态按代际清理未用票据 */
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  /** 测试注入：替换真实 CLI 提供方 */
  providerFactory?: (options: CliSubagentProviderOptions) => SubagentProvider;
  /** 测试注入：审批等待上限 */
  approvalTimeoutMs?: number;
}
