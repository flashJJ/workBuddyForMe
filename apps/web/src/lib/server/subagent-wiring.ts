import { getDataRoot } from '@wbfm/config';
import { createSettingsRepository } from '@wbfm/database';
import {
  createCliSubagentProvider,
  createSubagentRunService,
  type CliSubagentProviderOptions,
  type SubagentProvider,
  type SubagentRunServiceDeps,
} from '@wbfm/core/agents';
import { createFileGuard } from '@wbfm/core/workspace';
import { createSettingsService, type ServiceDeps } from '@wbfm/core/services';
import { createSandboxTaskRunner } from '@wbfm/sandbox';

interface SubagentWiringInput {
  deps: ServiceDeps;
  providers: SubagentRunServiceDeps['providers'];
  approvals: SubagentRunServiceDeps['approvals'];
  workSignals: SubagentRunServiceDeps['workSignals'];
  sessionLog: SubagentRunServiceDeps['sessionLog'];
  completions: SubagentRunServiceDeps['completions'];
}

/**
 * v2.11：外部代理运行服务装配。
 * v5.2 M3：有沙箱宿主时 CLI 经 SandboxTaskRunner 执行，cwd 先过 FileGuard；
 * 无宿主（纯 Web/dev）沿用直连 spawn，策略收紧留给 M5。
 */
export function createSubagentRunsForApp(input: SubagentWiringInput) {
  const dataRoot = getDataRoot();
  const guard = createFileGuard({
    dataRoot,
    settings: createSettingsRepository(input.deps.db),
  });
  const hostPath = process.env.WBFM_SANDBOX_HOST;
  const sandbox = hostPath
    ? createSandboxTaskRunner({
        hostPath,
        ...(process.env.WBFM_MCP_NODE ? { nodePath: process.env.WBFM_MCP_NODE } : {}),
        authorizedRoots: () => guard.listRoots(),
      })
    : null;
  const providerFactory = (options: CliSubagentProviderOptions): SubagentProvider =>
    createCliSubagentProvider({
      ...options,
      ...(sandbox
        ? { sandbox, assertCwdAllowed: (cwd: string) => void guard.assertAllowed(cwd) }
        : {}),
    });

  return createSubagentRunService({
    db: input.deps.db,
    providers: input.providers,
    approvals: input.approvals,
    workSignals: input.workSignals,
    sessionLog: input.sessionLog,
    completions: input.completions,
    settings: createSettingsService(input.deps),
    audit: input.deps.audit,
    dataRoot,
    providerFactory,
  });
}
