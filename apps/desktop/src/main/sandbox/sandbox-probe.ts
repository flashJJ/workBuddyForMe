/**
 * 沙箱模式探测与缓存（v5.2 M2）。
 *
 * 顺序：AppContainer → Low IL → app_layer。只有真实拉起进程成功才算可用；
 * 结果按进程缓存，避免每次启动宿主都做一次探测。降级原因进入审计。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SandboxEffectiveMode } from '@wbfm/shared/schemas';
import { deleteAppContainerProfile, ensureAppContainerProfile, launchInAppContainer } from './appcontainer';
import { grantAppContainerAccess } from './acl';
import { launchWithLowIntegrity } from './low-integrity';
import { getWin32 } from './win32';

export interface SandboxModeDetection {
  mode: SandboxEffectiveMode;
  /** appcontainer 时为 null；降级时说明原因 */
  reason: string | null;
}

const PROBE_PROFILE = 'WBFM.Sandbox.Probe';
const PROBE_TIMEOUT_MS = 15_000;

let cached: SandboxModeDetection | null = null;

function shellExitCommand(): string {
  const comspec = process.env.ComSpec ?? 'cmd.exe';
  return `"${comspec}" /c exit 0`;
}

function probeAppContainer(): { ok: boolean; reason: string | null } {
  const profile = ensureAppContainerProfile(PROBE_PROFILE, 'WorkBuddyForMe 沙箱探测');
  if (!profile) return { ok: false, reason: 'AppContainer profile 不可用' };
  const dir = mkdtempSync(join(tmpdir(), 'wbfm-sandbox-probe-'));
  try {
    if (!grantAppContainerAccess(dir, profile.sid, 'modify')) {
      return { ok: false, reason: 'AppContainer ACL 授权失败' };
    }
    const result = launchInAppContainer(profile, {
      commandLine: shellExitCommand(),
      cwd: dir,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (result.exitCode === 0) return { ok: true, reason: null };
    return { ok: false, reason: result.error ?? `AppContainer 探测退出码 ${result.exitCode}` };
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 延迟回收子进程句柄，临时目录留给系统清理
    }
    deleteAppContainerProfile(PROBE_PROFILE);
  }
}

function probeLowIntegrity(): { ok: boolean; reason: string | null } {
  const dir = mkdtempSync(join(tmpdir(), 'wbfm-sandbox-probe-'));
  try {
    const result = launchWithLowIntegrity({
      commandLine: shellExitCommand(),
      cwd: dir,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (result.exitCode === 0) return { ok: true, reason: null };
    return { ok: false, reason: result.error ?? `Low IL 探测退出码 ${result.exitCode}` };
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 同上：句柄延迟回收
    }
  }
}

/** 探测实际可用模式（带进程内缓存） */
export function detectSandboxMode(): SandboxModeDetection {
  if (cached) return cached;
  if (!getWin32()) {
    cached = { mode: 'app_layer', reason: '非 Windows 或 Win32 FFI 不可用' };
    return cached;
  }
  const appContainer = probeAppContainer();
  if (appContainer.ok) {
    cached = { mode: 'appcontainer', reason: null };
    return cached;
  }
  const lowIntegrity = probeLowIntegrity();
  if (lowIntegrity.ok) {
    cached = { mode: 'low_integrity', reason: appContainer.reason };
    return cached;
  }
  const reasons = [appContainer.reason, lowIntegrity.reason].filter(Boolean).join('；');
  cached = { mode: 'app_layer', reason: reasons || '沙箱不可用' };
  return cached;
}

/** 清空缓存（设置变更或测试使用） */
export function resetSandboxModeDetection(): void {
  cached = null;
}
