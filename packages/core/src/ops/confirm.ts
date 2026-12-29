import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson } from '@wbfm/shared/schemas';

/**
 * v7.57：确认令牌（一次性、绑定命令 id + 参数哈希 + 调用会话，短 TTL）。
 * 令牌只允许交给用户确认后回传；缺失/过期/参数篡改/跨会话重放一律拒绝。
 */
export interface OpsConfirmGrant {
  token: string;
  commandId: string;
  argsHash: string;
  conversationId: string | null;
  expiresAt: number;
  used: boolean;
}

export interface OpsConfirmOptions {
  now?: () => number;
  ttlMs?: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
/** 内存令牌表上限：违规/长期运行只保留最近的未使用令牌，防止无界增长 */
const MAX_GRANTS = 512;
const grants = new Map<string, OpsConfirmGrant>();

/** 仅在签发时清理已用/已过期条目，保留旧条目以维持 confirm_used/confirm_expired 语义 */
function pruneGrants(now: number): void {
  for (const [token, grant] of grants) {
    if (grant.used || now > grant.expiresAt) grants.delete(token);
  }
  while (grants.size >= MAX_GRANTS) {
    const oldest = grants.keys().next().value;
    if (oldest === undefined) break;
    grants.delete(oldest);
  }
}

export function hashOpsArgs(args: unknown): string {
  return createHash('sha256').update(canonicalJson(args ?? {})).digest('hex');
}

export function issueOpsConfirmToken(
  input: { commandId: string; args: unknown; conversationId?: string | null },
  options: OpsConfirmOptions = {},
): { token: string; expiresAt: number } {
  const now = (options.now ?? Date.now)();
  pruneGrants(now);
  const token = `ops_${randomUUID()}`;
  const expiresAt = now + (options.ttlMs ?? DEFAULT_TTL_MS);
  grants.set(token, {
    token,
    commandId: input.commandId,
    argsHash: hashOpsArgs(input.args),
    conversationId: input.conversationId ?? null,
    expiresAt,
    used: false,
  });
  return { token, expiresAt };
}

export type OpsConfirmCheck =
  | { ok: true }
  | { ok: false; reason: 'confirm_missing' | 'confirm_invalid' | 'confirm_expired' | 'confirm_used' | 'confirm_scope_mismatch' };

export function consumeOpsConfirmToken(
  token: string | undefined,
  input: { commandId: string; args: unknown; conversationId?: string | null },
  options: OpsConfirmOptions = {},
): OpsConfirmCheck {
  if (!token) return { ok: false, reason: 'confirm_missing' };
  const grant = grants.get(token);
  if (!grant) return { ok: false, reason: 'confirm_invalid' };
  if (grant.used) return { ok: false, reason: 'confirm_used' };
  const now = (options.now ?? Date.now)();
  if (now > grant.expiresAt) return { ok: false, reason: 'confirm_expired' };
  if (
    grant.commandId !== input.commandId ||
    grant.argsHash !== hashOpsArgs(input.args) ||
    grant.conversationId !== (input.conversationId ?? null)
  ) {
    return { ok: false, reason: 'confirm_scope_mismatch' };
  }
  grant.used = true;
  return { ok: true };
}

/** 测试辅助：清空内存令牌（不暴露给运行时） */
export function resetOpsConfirmTokensForTest(): void {
  grants.clear();
}

/** 测试辅助：当前内存令牌条数（验证有界清理） */
export function opsConfirmGrantCountForTest(): number {
  return grants.size;
}
