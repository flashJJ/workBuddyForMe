/**
 * AppContainer 宿主授权（v5.2 M3）：
 * 宿主脚本/Node 只读执行、宿主工作目录与 FileGuard 授权根可写；
 * 授权根变化时增量同步，命令目录按需只读授予。
 */
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import {
  ensureAppContainerProfile,
  SANDBOX_APP_CONTAINER_NAME,
  type AppContainerProfile,
} from '../appcontainer';
import { grantAppContainerAccess, syncAppContainerAccess } from '../acl';

export const INTERNET_CLIENT_SID = 'S-1-15-3-1';

export interface HostAccessOptions {
  hostPath: string;
  nodePath: string;
  hostCwd: string;
  profileName?: string;
  network?: boolean;
  authorizedRoots?: () => string[];
}

export interface HostAccess {
  profile: AppContainerProfile;
  capabilitySids: string[];
  /** 授权根变化时同步；返回错误描述（成功或无变化为 null） */
  syncRoots(): string | null;
  grantCommand(command: string): void;
}

export type HostAccessResult = { ok: true; access: HostAccess } | { ok: false; error: string };

export function prepareHostAccess(options: HostAccessOptions): HostAccessResult {
  const profile = ensureAppContainerProfile(
    options.profileName ?? SANDBOX_APP_CONTAINER_NAME,
  );
  if (!profile) return { ok: false, error: 'AppContainer profile 不可用' };
  try {
    mkdirSync(options.hostCwd, { recursive: true });
  } catch {
    return { ok: false, error: `无法创建宿主工作目录：${options.hostCwd}` };
  }
  if (!grantAppContainerAccess(options.hostCwd, profile.sid, 'modify')) {
    return { ok: false, error: '宿主工作目录 ACL 授权失败' };
  }
  for (const dir of [dirname(options.hostPath), dirname(options.nodePath)]) {
    grantAppContainerAccess(dir, profile.sid, 'read');
  }

  let grantedRoots: string[] = [];
  const grantedCommandDirs = new Set<string>();

  const access: HostAccess = {
    profile,
    capabilitySids: options.network === false ? [] : [INTERNET_CLIENT_SID],
    syncRoots() {
      const roots = options.authorizedRoots?.() ?? [];
      if (roots.join('|') === grantedRoots.join('|')) return null;
      const sync = syncAppContainerAccess(profile.sid, roots, grantedRoots);
      grantedRoots = roots;
      return sync.failed.length > 0 ? `授权根 ACL 同步失败：${sync.failed.length} 项` : null;
    },
    grantCommand(command) {
      if (!isAbsolute(command)) return;
      const dir = dirname(command);
      if (grantedCommandDirs.has(dir)) return;
      grantedCommandDirs.add(dir);
      grantAppContainerAccess(dir, profile.sid, 'read');
    },
  };
  const syncError = access.syncRoots();
  if (syncError) return { ok: false, error: syncError };
  return { ok: true, access };
}
