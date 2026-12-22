import { SUBAGENT_CLI_PROVIDER_ID } from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { CliSubagentProviderOptions } from '../../cli/cli-subagent-provider';
import type { SubagentProvider, SubagentProviderRegistry } from '../subagent-provider';
import type { SubagentPendingRun } from '../subagent-run-scope';

/**
 * v2.11：按设置重建本地 CLI 外部代理提供方（从 subagent-run-service 拆出守行数门禁）。
 * 关闭即取消在途运行；配置签名不变时不重建。
 */
export interface SubagentProviderRefreshParams {
  settings: { get(): AppSettings };
  providers: SubagentProviderRegistry;
  pending: Map<string, SubagentPendingRun>;
  providerFactory: (options: CliSubagentProviderOptions) => SubagentProvider;
  cancelPending: (id: string, entry: SubagentPendingRun) => void;
}

export function createSubagentProviderRefresher(params: SubagentProviderRefreshParams): () => void {
  const { settings, providers, pending, providerFactory, cancelPending } = params;
  let unregister: (() => void) | null = null;
  let registeredSignature: string | null = null;

  return function refresh(): void {
    const current = settings.get();
    const command = (current.subagentCliCommand ?? '').trim();
    const args = current.subagentCliArgs ?? [];
    const enabled = current.subagentCliEnabled === true && command !== '';
    if (!enabled) {
      unregister?.();
      unregister = null;
      registeredSignature = null;
      // 关闭即取消在途运行（审批等待与运行中一并收敛为 cancelled；推进统一 runControl 代际）
      for (const [id, entry] of pending) cancelPending(id, entry);
      return;
    }
    const signature = JSON.stringify([
      command,
      args,
      current.subagentCliTimeoutMs,
      current.subagentCliMaxOutputBytes,
      current.sandboxSettings ?? null,
    ]);
    if (signature === registeredSignature) return;
    unregister?.();
    unregister = providers.register(
      providerFactory({
        id: SUBAGENT_CLI_PROVIDER_ID,
        label: '本地 CLI 外部代理',
        command,
        args,
        timeoutMs: current.subagentCliTimeoutMs ?? 600_000,
        maxOutputBytes: current.subagentCliMaxOutputBytes ?? 2_097_152,
      }),
    );
    registeredSignature = signature;
  };
}
