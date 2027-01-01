import { getDataRoot, getEnvFlag } from '@wbfm/config';
import { createSettingsRepository, type DatabaseInstance } from '@wbfm/database';
import { createFileGuard } from '@wbfm/core/workspace';
import type { AuditService } from '@wbfm/core/governance';
import type { AppSettings } from '@wbfm/shared/types';
import { SANDBOX_DEFAULTS } from '@wbfm/shared/constants';
import { createSandboxTaskRunner } from '@wbfm/sandbox';
import type {
  SandboxAuditEvent,
  SandboxSettings,
  SandboxStatus,
  SandboxTaskRunner,
} from '@wbfm/shared/schemas';

/**
 * v5.2 M5：托管服务侧的沙箱运行时单例。
 * - 策略来自 settings（sandbox / app_layer / off），模式变化时重建 runner；
 * - AppContainer ACL 授权根复用 FileGuard；
 * - 宿主事件写审计账本，状态供健康面板读取。
 */
export interface SandboxRuntime {
  /** 请求沙箱且有宿主脚本时返回 runner；off/app_layer 返回 null（直连 spawn） */
  runnerOrNull(): SandboxTaskRunner | null;
  status(): SandboxStatus;
  settings(): SandboxSettings;
  assertCwdAllowed(cwd: string): void;
  shutdown(): Promise<void>;
}

export interface SandboxRuntimeDeps {
  db: DatabaseInstance;
  audit?: AuditService;
  settings: { get(): AppSettings };
}

/** 宿主事件 → 审计账本（M5；导出以便单测） */
export function forwardSandboxAudit(
  audit: AuditService | undefined,
  event: SandboxAuditEvent,
): void {
  audit?.safeAppend({
    kind: event.kind,
    actor: 'system',
    reasonCode: event.kind,
    outcome: JSON.stringify(event.detail),
  });
}

export function createSandboxRuntime(deps: SandboxRuntimeDeps): SandboxRuntime {
  const dataRoot = getDataRoot();
  const guard = createFileGuard({
    dataRoot,
    settings: createSettingsRepository(deps.db),
  });
  const settingsService = deps.settings;
  const hostPath = getEnvFlag('sandboxHost');
  const nodePath = getEnvFlag('mcpNode');
  let cached: { signature: string; runner: SandboxTaskRunner | null } | null = null;

  function settings(): SandboxSettings {
    return settingsService.get().sandboxSettings ?? SANDBOX_DEFAULTS;
  }

  function resolveRunner(): SandboxTaskRunner | null {
    const current = settings();
    const signature = JSON.stringify(current);
    if (cached?.signature === signature) return cached.runner;
    if (cached?.runner) void cached.runner.shutdown();
    const runner =
      current.mode === 'sandbox' && hostPath
        ? createSandboxTaskRunner({
            hostPath,
            ...(nodePath ? { nodePath } : {}),
            network: current.network,
            idleMs: current.hostIdleMs,
            authorizedRoots: () => guard.listRoots(),
            onAudit: (event) => forwardSandboxAudit(deps.audit, event),
          })
        : null;
    cached = { signature, runner };
    return runner;
  }

  function status(): SandboxStatus {
    const runner = resolveRunner();
    if (runner?.status) return runner.status();
    const current = settings();
    return {
      state: 'stopped',
      mode: 'app_layer',
      degraded: false,
      degradedReason: current.mode === 'off' ? 'policy:off' : 'policy:app_layer',
      hostId: null,
      pid: null,
      lastTaskAt: null,
      lastError: null,
      restarts: 0,
    };
  }

  return {
    runnerOrNull: resolveRunner,
    status,
    settings,
    assertCwdAllowed(cwd) {
      guard.assertAllowed(cwd);
    },
    async shutdown() {
      await cached?.runner?.shutdown();
      cached = null;
    },
  };
}
