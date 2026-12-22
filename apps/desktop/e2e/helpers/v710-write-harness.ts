import { execFile } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export interface WbfmBridge {
  token: string;
  baseUrl: string;
  isManaged: boolean;
}

export interface TaskDetail {
  run: { id: string; status: string; stopReason?: string | null };
  steps: Array<{ kind: string; toolName: string | null; status: string; resultJson: string; error?: string }>;
}

export interface PendingApproval {
  id: string;
  runId: string | null;
  tool?: string;
}

/** 与 smoke.spec 相同的 SAC 降级宿主（仅 WBFM_SAC_BLOCKED=1 时使用） */
export function ensureElectronHost(releaseDir: string, officialElectron: string): string {
  const hostExe = path.join(releaseDir, 'WbfmElectronHost.exe');
  if (!existsSync(hostExe)) {
    // 与 smoke.spec 相同的 SAC 降级宿主（仅 WBFM_SAC_BLOCKED=1 时使用）
    copyFileSync(officialElectron, hostExe);
  }
  return hostExe;
}

export function parseActionStep(detail: TaskDetail, toolName: string): Record<string, Record<string, unknown>> {
  const raw = detail.steps.find((item) => item.kind === 'action' && item.toolName === toolName);
  const step = raw?.status === 'completed' ? raw : undefined;
  if (!step) {
    throw new Error(`未找到成功的 ${toolName} 步骤：${JSON.stringify({
      steps: detail.steps.map((s) => ({ tool: s.toolName, status: s.status, error: s.error })),
      raw: raw?.resultJson,
    })}`);
  }
  return JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
}

export async function closeTestNotepads(): Promise<void> {
  await new Promise<void>((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-Command',
        "Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*v710-e2e-file-*' } | Stop-Process -Force"],
      () => resolve(),
    );
  });
}
