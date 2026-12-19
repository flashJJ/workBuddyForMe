import { getDataRoot } from '@wbfm/config';
import { createCliSubagentProvider } from '@wbfm/core/agents';
import {
  createSubagentRunService,
  type CliSubagentProviderOptions,
  type SubagentProvider,
  type SubagentRunServiceDeps,
} from '@wbfm/core/agents';
import { createSettingsService, type ServiceDeps } from '@wbfm/core/services';
import type { SandboxRuntime } from './sandbox';

interface SubagentWiringInput {
  deps: ServiceDeps;
  providers: SubagentRunServiceDeps['providers'];
  approvals: SubagentRunServiceDeps['approvals'];
  workSignals: SubagentRunServiceDeps['workSignals'];
  sessionLog: SubagentRunServiceDeps['sessionLog'];
  completions: SubagentRunServiceDeps['completions'];
  sandbox: SandboxRuntime;
}

/**
 * v2.11：外部代理运行服务装配。
 * v5.2 M5：按沙箱策略每轮解析 runner；cwd 先过 FileGuard，再下发沙箱。
 */
export function createSubagentRunsForApp(input: SubagentWiringInput) {
  const dataRoot = getDataRoot();
  const providerFactory = (options: CliSubagentProviderOptions): SubagentProvider => {
    const sandbox = input.sandbox.runnerOrNull();
    return createCliSubagentProvider({
      ...options,
      ...(sandbox
        ? {
            sandbox,
            assertCwdAllowed: (cwd: string) => input.sandbox.assertCwdAllowed(cwd),
          }
        : {}),
    });
  };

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
    ...(input.deps.desktopRunControl ? { desktopRunControl: input.deps.desktopRunControl } : {}),
    ...(input.deps.cancelRunTickets ? { cancelRunTickets: input.deps.cancelRunTickets } : {}),
    providerFactory,
  });
}
