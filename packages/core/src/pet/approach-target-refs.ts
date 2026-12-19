/**
 * v7.9 Task 5 D1-A：服务端签发的一次性接近目标引用。
 * 只接受已登记在受信任 SpatialTargetRegistry 的目标；兑换时校验一次性、TTL 与
 * registry 同 targetId+observationGeneration+providerIdentity，失败一律 fail-closed。
 */
import { randomBytes } from 'node:crypto';
import type { SpatialTarget, SpatialTargetRegistry } from '@wbfm/shared/schemas';

export const APPROACH_TARGET_REF_MAX = 128;
const DEFAULT_MAX_REFS = 128;
const TOKEN_BYTES = 18;

export interface ApproachTargetRefMeta {
  label?: string;
  role?: string;
}

export interface IssuedApproachTargetRef {
  ref: string;
  expiresAt: number;
}

export type ApproachTargetRefFailureReason =
  | 'ref-invalid'
  | 'ref-consumed'
  | 'ref-expired'
  | 'target-stale'
  | 'target-mismatch';

export type ApproachTargetRefRedeemResult =
  | { ok: true; target: SpatialTarget; meta?: ApproachTargetRefMeta }
  | { ok: false; reason: ApproachTargetRefFailureReason };

export interface ApproachTargetRefStoreOptions {
  registry: Pick<SpatialTargetRegistry, 'get'>;
  now?: () => number;
  issueToken?: () => string;
  maxRefs?: number;
}

interface StoredApproachTargetRef {
  targetId: string;
  observationGeneration: number;
  identityKey: string;
  expiresAt: number;
  meta?: ApproachTargetRefMeta;
  consumed: boolean;
}

function identityKey(target: Pick<SpatialTarget, 'providerIdentity'>): string {
  return JSON.stringify(target.providerIdentity);
}

function defaultToken(): string {
  return `apr_${randomBytes(TOKEN_BYTES).toString('base64url')}`;
}

export class ApproachTargetRefStore {
  private readonly registry: Pick<SpatialTargetRegistry, 'get'>;
  private readonly now: () => number;
  private readonly issueToken: () => string;
  private readonly maxRefs: number;
  private readonly refs = new Map<string, StoredApproachTargetRef>();

  constructor(options: ApproachTargetRefStoreOptions) {
    this.registry = options.registry;
    this.now = options.now ?? Date.now;
    this.issueToken = options.issueToken ?? defaultToken;
    this.maxRefs = Number.isInteger(options.maxRefs) && (options.maxRefs as number) > 0
      ? Math.min(options.maxRefs as number, DEFAULT_MAX_REFS)
      : DEFAULT_MAX_REFS;
  }

  get size(): number {
    this.prune();
    return this.refs.size;
  }

  /** 为当前 registry 中仍有效的目标签发一次性引用；目标不在 registry 或无剩余 TTL 返回 null。 */
  issue(target: SpatialTarget, meta?: ApproachTargetRefMeta): IssuedApproachTargetRef | null {
    const now = this.now();
    this.prune();
    if (!target || typeof target.targetId !== 'string' || target.targetId.length === 0 ||
        !Number.isInteger(target.observationGeneration) || target.observationGeneration < 0 ||
        !Number.isFinite(target.expiresAt) || target.expiresAt <= now) return null;
    const current = this.registry.get(target.targetId, target.observationGeneration, now);
    if (!current || identityKey(current) !== identityKey(target)) return null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ref = this.issueToken();
      if (typeof ref !== 'string' || ref.length === 0 || ref.length > APPROACH_TARGET_REF_MAX ||
          this.refs.has(ref)) continue;
      while (this.refs.size >= this.maxRefs) {
        const oldest = this.refs.keys().next().value;
        if (oldest === undefined) break;
        this.refs.delete(oldest);
      }
      const stored: StoredApproachTargetRef = {
        targetId: target.targetId,
        observationGeneration: target.observationGeneration,
        identityKey: identityKey(target),
        expiresAt: target.expiresAt,
        consumed: false,
        ...(meta && (meta.label !== undefined || meta.role !== undefined)
          ? { meta: { ...(meta.label !== undefined ? { label: meta.label } : {}), ...(meta.role !== undefined ? { role: meta.role } : {}) } }
          : {}),
      };
      this.refs.set(ref, stored);
      return { ref, expiresAt: target.expiresAt };
    }
    return null;
  }

  /** 一次性兑换：成功后即作废；过期、旧代际、registry 失效或身份变化均拒绝。 */
  redeem(ref: string): ApproachTargetRefRedeemResult {
    if (typeof ref !== 'string' || ref.length === 0 || ref.length > APPROACH_TARGET_REF_MAX) {
      return { ok: false, reason: 'ref-invalid' };
    }
    const stored = this.refs.get(ref);
    if (!stored) return { ok: false, reason: 'ref-invalid' };
    if (stored.consumed) return { ok: false, reason: 'ref-consumed' };
    const now = this.now();
    if (stored.expiresAt <= now) {
      this.refs.delete(ref);
      return { ok: false, reason: 'ref-expired' };
    }
    const target = this.registry.get(stored.targetId, stored.observationGeneration, now);
    if (!target) {
      this.refs.delete(ref);
      return { ok: false, reason: 'target-stale' };
    }
    if (identityKey(target) !== stored.identityKey) {
      return { ok: false, reason: 'target-mismatch' };
    }
    stored.consumed = true;
    return {
      ok: true,
      target: structuredClone(target),
      ...(stored.meta ? { meta: { ...stored.meta } } : {}),
    };
  }

  clear(): void {
    this.refs.clear();
  }

  private prune(): void {
    const now = this.now();
    for (const [ref, stored] of this.refs) {
      if (stored.consumed || stored.expiresAt <= now) this.refs.delete(ref);
    }
  }
}

interface ApproachTargetRefHolder {
  __WBFM_APPROACH_TARGET_REF_STORES__?: WeakMap<object, ApproachTargetRefStore>;
}

/** 同一 registry（Next 多 route chunk 共享 globalThis provider）复用同一引用存储。 */
export function getSharedApproachTargetRefStore(
  registry: Pick<SpatialTargetRegistry, 'get'>,
): ApproachTargetRefStore {
  const holder = globalThis as ApproachTargetRefHolder;
  holder.__WBFM_APPROACH_TARGET_REF_STORES__ ??= new WeakMap();
  const key = registry as object;
  const existing = holder.__WBFM_APPROACH_TARGET_REF_STORES__.get(key);
  if (existing) return existing;
  const created = new ApproachTargetRefStore({ registry });
  holder.__WBFM_APPROACH_TARGET_REF_STORES__.set(key, created);
  return created;
}
