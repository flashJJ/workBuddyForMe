/**
 * 沙箱 ACL 同步（v5.2 M2）。
 *
 * AppContainer 令牌不属于 Users，默认只能读系统资源；授权根需要显式授予
 * `*<SID>:(OI)(CI)M`，只读依赖授予 `RX`。Low 完整性降级则依赖目录完整性标签。
 * icacls 为短命令，同步执行以便调用方立即拿到结果。
 */
import { spawnSync } from 'node:child_process';

export type AclAccess = 'read' | 'modify';

const RIGHTS: Record<AclAccess, string> = {
  read: '(OI)(CI)RX',
  modify: '(OI)(CI)M',
};

function runIcacls(args: string[]): boolean {
  const result = spawnSync('icacls', args, { windowsHide: true, encoding: 'utf8' });
  if (result.error) return false;
  return result.status === 0;
}

/** 给 AppContainer SID 授予目录/文件访问权 */
export function grantAppContainerAccess(
  path: string,
  sid: string,
  access: AclAccess = 'modify',
): boolean {
  return runIcacls([path, '/grant', `*${sid}:${RIGHTS[access]}`]);
}

/** 撤销 AppContainer SID 的显式授权（保留继承项） */
export function revokeAppContainerAccess(path: string, sid: string): boolean {
  return runIcacls([path, '/remove:g', `*${sid}`]);
}

/**
 * 授权根变更时同步：新增的授予、移除的撤销。
 * 返回逐项结果，调用方据此审计；单条失败不中断其余根。
 */
export function syncAppContainerAccess(
  sid: string,
  desired: string[],
  previous: string[] = [],
  access: AclAccess = 'modify',
): { granted: string[]; revoked: string[]; failed: string[] } {
  const desiredSet = new Set(desired);
  const previousSet = new Set(previous);
  const granted: string[] = [];
  const revoked: string[] = [];
  const failed: string[] = [];
  for (const path of desiredSet) {
    if (previousSet.has(path)) continue;
    if (grantAppContainerAccess(path, sid, access)) granted.push(path);
    else failed.push(path);
  }
  for (const path of previousSet) {
    if (desiredSet.has(path)) continue;
    if (revokeAppContainerAccess(path, sid)) revoked.push(path);
    else failed.push(path);
  }
  return { granted, revoked, failed };
}

/** 将目录标记为 Low 完整性，使低 IL 进程可写（部分文件系统不支持） */
export function setLowIntegrity(path: string): boolean {
  return runIcacls([path, '/setintegritylevel', '(OI)(CI)L']);
}
