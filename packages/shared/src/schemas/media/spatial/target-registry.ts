/** v7.9 Task 2：内存目标代际状态机；targetId 不是授权凭证，旧晚到观察不能覆盖新代际。 */
import { spatialTargetSchema, type SpatialTarget } from './target';

export type TargetUpsertResult =
  | { ok: true; target: SpatialTarget }
  | { ok: false; reason: 'invalid-target' | 'stale-generation' | 'identity-conflict' };

function identityKey(target: SpatialTarget): string {
  return JSON.stringify(target.providerIdentity);
}

/** 调用方只能拿快照，不能通过修改返回对象延长 TTL 或替换身份。 */
function snapshot(target: SpatialTarget): SpatialTarget {
  return structuredClone(target);
}

export class SpatialTargetRegistry {
  private readonly targets = new Map<string, SpatialTarget>();
  /** TTL/remove 只删目标内容；高水位防止旧晚到观察借删除后复活。 */
  private readonly highWater = new Map<string, { generation: number; identity: string }>();

  upsert(input: unknown, now: number): TargetUpsertResult {
    const parsed = spatialTargetSchema.safeParse(input);
    if (!parsed.success) return { ok: false, reason: 'invalid-target' };
    const target = parsed.data;
    const identity = identityKey(target);
    const previous = this.targets.get(target.targetId);
    const high = this.highWater.get(target.targetId);
    const seenGeneration = previous?.observationGeneration ?? high?.generation ?? -1;
    const seenIdentity = previous ? identityKey(previous) : high?.identity;
    if (target.observationGeneration <= seenGeneration) {
      return { ok: false, reason: 'stale-generation' };
    }
    if (seenIdentity !== undefined && seenIdentity !== identity) {
      return { ok: false, reason: 'identity-conflict' };
    }
    this.highWater.set(target.targetId, { generation: target.observationGeneration, identity });
    this.targets.set(target.targetId, target);
    this.expire(now);
    return { ok: true, target: snapshot(target) };
  }

  get(targetId: string, observationGeneration: number, now: number): SpatialTarget | null {
    const target = this.targets.get(targetId);
    if (!target || target.observationGeneration !== observationGeneration || target.expiresAt <= now) {
      if (target && target.expiresAt <= now) this.targets.delete(targetId);
      return null;
    }
    return snapshot(target);
  }

  /** 仅返回当前有效且可用于指示的副本；是否可点击仍需 v7.10 独立授权。 */
  list(now: number): SpatialTarget[] {
    this.expire(now);
    return [...this.targets.values()].map(snapshot);
  }

  /** generation 必填：旧回调的无代际清理不能删除新一代目标。 */
  remove(targetId: string, observationGeneration: number): boolean {
    const target = this.targets.get(targetId);
    if (!target || target.observationGeneration !== observationGeneration) return false;
    return this.targets.delete(targetId);
  }

  clear(): void { this.targets.clear(); this.highWater.clear(); }
  get size(): number { return this.targets.size; }

  private expire(now: number): void {
    for (const [id, target] of this.targets) {
      if (target.expiresAt <= now) this.targets.delete(id);
    }
  }
}
