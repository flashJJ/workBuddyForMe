import { randomUUID } from 'node:crypto';
import {
  cloneRecord,
  matchesQuery,
  normalizePaths,
  optionalInt,
  requireString,
  type ActionGrantInput,
  type ActionGrantQuery,
  type ActionGrantRecord,
} from './task-grant-matching';

export type { ActionGrantInput, ActionGrantQuery, ActionGrantRecord } from './task-grant-matching';

/**
 * v0.7 M2 任务级批量授权（remember='task'）：
 * 内存注册表，按任务作用域（对话 id / 任务运行 id）记录已授权工具，
 * 进程重启即失效——区别于 assistant/all 的落库长期授权。
 *
 * v7.10 Task 2（V710-R0-4 / FR-3）：
 * - 保留 grant/isGranted 兼容入口（原始 Set<toolName> 记录，不构成桌面写自动授权）；
 * - 新增按 ActionBinding 的精确授权记录（tool/action/mode/targetId+generation/路径/Origin/argsHash/过期/grantId）；
 * - 旧 Set<toolName> 仅对显式低风险单模式白名单可复用；复合 MCP、路径写、桌面输入与浏览器写一律排除；
 * - clear/clearRun 仅清理匹配范围/runGeneration 的记录，旧 run 清理不误伤新代际。
 */

/** 旧 scope→Set<toolName> 可复用的显式低风险单模式白名单（禁止加入桌面写/复合/路径写/命令类）。 */
export const LEGACY_TASK_GRANT_ALLOWLIST: readonly string[] = Object.freeze([
  'screen_snapshot',
  'window_list',
  'uia_list',
  'browser_read',
  'browser_snapshot',
  'browser_observe',
  'knowledge_search',
  'current_time',
]);

export function isLegacyTaskGrantAllowed(toolName: string): boolean {
  return (LEGACY_TASK_GRANT_ALLOWLIST as readonly string[]).includes(toolName);
}

export interface TaskGrantRegistry {
  /** 授权某工具在该作用域内后续调用免确认（兼容入口；仅白名单工具可被门控复用） */
  grant(toolName: string, scope: string): void;
  isGranted(toolName: string, scope: string): boolean;
  /** 旧 grant 是否既命中原始记录又属于低风险白名单 */
  isLegacyGrantUsable(toolName: string, scope: string): boolean;
  /** v7.10 Task 2：新增按 ActionBinding 的精确授权记录 */
  grantAction(input: ActionGrantInput): ActionGrantRecord;
  /** 仅当全部绑定字段一致且未过期（now < expiresAt）时返回记录 */
  matchActionGrant(query: ActionGrantQuery): ActionGrantRecord | null;
  revokeActionGrant(grantId: string, scope?: string): boolean;
  listActionGrants(scope?: string): ActionGrantRecord[];
  /** 清空指定作用域（任务结束/会话删除时调用）；缺省清空全部 */
  clear(scope?: string): void;
  /** 仅清理指定 runGeneration 的 action grants（旧 run 清理不触碰新代际） */
  clearRun(scope: string, runGeneration: number): void;
}

export interface TaskGrantRegistryOptions {
  /** 注入时钟（毫秒），默认 Date.now */
  now?: () => number;
}

export function createTaskGrantRegistry(options: TaskGrantRegistryOptions = {}): TaskGrantRegistry {
  const nowFn = options.now ?? Date.now;
  const grants = new Map<string, Set<string>>();
  const actionGrants = new Map<string, ActionGrantRecord>();
  const isGrantedRaw = (toolName: string, scope: string): boolean =>
    grants.get(scope)?.has(toolName) ?? false;

  const pruneExpired = (scope?: string): void => {
    const now = nowFn();
    for (const [grantId, record] of actionGrants) {
      if (scope !== undefined && record.scope !== scope) continue;
      if (now >= record.expiresAt) actionGrants.delete(grantId);
    }
  };

  return {
    grant(toolName, scope) {
      const set = grants.get(scope) ?? new Set<string>();
      set.add(toolName);
      grants.set(scope, set);
    },
    isGranted(toolName, scope) {
      return isGrantedRaw(toolName, scope);
    },
    isLegacyGrantUsable(toolName, scope) {
      return isLegacyTaskGrantAllowed(toolName) && isGrantedRaw(toolName, scope);
    },
    grantAction(input) {
      const issuedAt = input.issuedAt ?? nowFn();
      const expiresAt = input.expiresAt;
      if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
        throw new Error('ActionGrant.expiresAt 必须晚于 issuedAt');
      }
      const targetGeneration = optionalInt(input.targetGeneration, 'targetGeneration');
      if (targetGeneration === undefined) throw new Error('ActionGrant.targetGeneration 必填');
      const runGeneration = optionalInt(input.runGeneration, 'runGeneration');
      const stopEpoch = optionalInt(input.stopEpoch, 'stopEpoch');
      const paths = normalizePaths(input.paths);
      const record: ActionGrantRecord = {
        grantId: requireString(input.grantId ?? randomUUID(), 'grantId'),
        scope: requireString(input.scope, 'scope'),
        server: input.server ?? 'builtin',
        toolName: requireString(input.toolName, 'toolName'),
        actionId: requireString(input.actionId, 'actionId'),
        mode: requireString(input.mode, 'mode'),
        ...(input.risk !== undefined ? { risk: input.risk } : {}),
        targetId: requireString(input.targetId, 'targetId'),
        targetGeneration,
        ...(paths !== undefined ? { paths } : {}),
        ...(input.origin !== undefined ? { origin: requireString(input.origin, 'origin') } : {}),
        argsHash: requireString(input.argsHash, 'argsHash'),
        ...(input.policyVersion !== undefined
          ? { policyVersion: requireString(input.policyVersion, 'policyVersion') }
          : {}),
        ...(input.policyHash !== undefined
          ? { policyHash: requireString(input.policyHash, 'policyHash') }
          : {}),
        ...(input.policyFingerprint !== undefined
          ? { policyFingerprint: requireString(input.policyFingerprint, 'policyFingerprint') }
          : {}),
        ...(runGeneration !== undefined ? { runGeneration } : {}),
        ...(stopEpoch !== undefined ? { stopEpoch } : {}),
        issuedAt,
        expiresAt,
      };
      actionGrants.set(record.grantId, cloneRecord(record));
      return cloneRecord(record);
    },
    matchActionGrant(query) {
      pruneExpired(query.scope);
      const now = query.now ?? nowFn();
      let matched: ActionGrantRecord | null = null;
      for (const record of actionGrants.values()) {
        if (!matchesQuery(record, query, now)) continue;
        if (matched === null || record.issuedAt >= matched.issuedAt) matched = record;
      }
      return matched ? cloneRecord(matched) : null;
    },
    revokeActionGrant(grantId, scope) {
      const record = actionGrants.get(grantId);
      if (!record) return false;
      if (scope !== undefined && record.scope !== scope) return false;
      actionGrants.delete(grantId);
      return true;
    },
    listActionGrants(scope) {
      pruneExpired(scope);
      const out: ActionGrantRecord[] = [];
      for (const record of actionGrants.values()) {
        if (scope === undefined || record.scope === scope) out.push(cloneRecord(record));
      }
      return out.sort((a, b) => a.issuedAt - b.issuedAt);
    },
    clear(scope) {
      if (scope === undefined) {
        grants.clear();
        actionGrants.clear();
        return;
      }
      grants.delete(scope);
      for (const [grantId, record] of actionGrants) {
        if (record.scope === scope) actionGrants.delete(grantId);
      }
    },
    clearRun(scope, runGeneration) {
      grants.delete(scope);
      for (const [grantId, record] of actionGrants) {
        if (record.scope !== scope) continue;
        if (record.runGeneration === undefined || record.runGeneration === runGeneration) {
          actionGrants.delete(grantId);
        }
      }
    },
  };
}
