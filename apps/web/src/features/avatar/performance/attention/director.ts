import {
  ATTENTION_PRIORITIES,
  type AttentionDecision,
  type AttentionTarget,
} from '@wbfm/shared/schemas';
import { attentionAngles } from '../gaze';
import { shortestAngleDelta } from '../turn';

/** 仅 pet 注意力；不接收会议 speaker/focus/camera。 */
export interface AttentionDirectorInput {
  now: number;
  bodyYaw: number;
  sleeping?: boolean;
  privacyMuted?: boolean;
  /** 显式空闲背对；与 attention/movement 方向独立。 */
  explicitFaceAway?: boolean;
  movementYaw?: number;
  lookAtAvailable?: boolean;
  headAvailable?: boolean;
  /** 场景约束下身体可达的最大绝对 yaw；缺省不限制。 */
  bodyYawLimit?: number;
  /** 距上次 select 的秒数；缺省由 now 差值推导，首帧最多释放 100ms。 */
  dt?: number;
  /** 屏幕点/矩形到宠物局部 yaw/pitch 的适配由 Task 2/5 提供。 */
  resolveScreenDirection?: (target: AttentionTarget, now: number) => ScreenDirection | null;
}

export interface ScreenDirection {
  yaw: number;
  pitch?: number;
}

interface Candidate {
  target: AttentionTarget;
  priority: number;
}

const RELEASE_LAMBDA = 8;
const MAX_DT = 0.1;

function finiteNow(now: number): number {
  return Number.isFinite(now) && now >= 0 ? now : 0;
}

function expired(target: AttentionTarget, now: number): boolean {
  return target.expiresAt !== null && target.expiresAt <= now;
}

/** 多来源候选 + 代际隔离；不直接写骨骼、窗口或会议状态。 */
export class AttentionDirector {
  private readonly candidates = new Map<string, Candidate>();
  private readonly maxGeneration = new Map<AttentionTarget['source'], number>();
  private lastSelectAt: number | null = null;
  private releaseWeight = 0;
  private lastYaw = 0;

  upsert(target: AttentionTarget): boolean {
    if (!Number.isSafeInteger(target.generation)) return false;
    const previous = this.candidates.get(target.source);
    const seen = this.maxGeneration.get(target.source) ?? -1;
    if (target.generation < seen) return false;
    if (!previous && target.generation === seen) return false;
    if (previous && target.attentionId !== previous.target.attentionId && target.generation === previous.target.generation) {
      return false;
    }
    this.maxGeneration.set(target.source, target.generation);
    const priority = ATTENTION_PRIORITIES[target.source];
    this.candidates.set(target.source, { target, priority });
    return true;
  }

  clear(source: AttentionTarget['source'], attentionId?: string, generation?: number): boolean {
    const current = this.candidates.get(source);
    if (!current) return false;
    if (attentionId !== undefined && current.target.attentionId !== attentionId) return false;
    if (generation !== undefined && current.target.generation > generation) return false;
    return this.candidates.delete(source);
  }

  clearAll(): void {
    this.candidates.clear();
  }

  select(input: AttentionDirectorInput): AttentionDecision {
    const now = finiteNow(input.now);
    for (const [source, candidate] of this.candidates) {
      if (expired(candidate.target, now)) this.candidates.delete(source);
    }
    const sorted = [...this.candidates.values()].sort((a, b) => b.priority - a.priority);
    const chosen = sorted[0];
    const privacyCandidate = chosen?.target.source === 'privacy' || chosen?.target.source === 'sleep';
    const muted = Boolean(input.sleeping || input.privacyMuted || privacyCandidate);
    const explicitFaceAway = Boolean(input.explicitFaceAway);
    const awayPriority = explicitFaceAway;
    const movementYaw = Number.isFinite(input.movementYaw) ? input.movementYaw! : 0;
    const elapsed = Number.isFinite(input.dt)
      ? Math.min(MAX_DT, Math.max(0, input.dt!))
      : this.lastSelectAt === null ? 0 : Math.min(MAX_DT, Math.max(0, (now - this.lastSelectAt) / 1000));
    this.lastSelectAt = now;

    if (!chosen || muted || awayPriority) {
      if (awayPriority || muted) this.releaseWeight = 0;
      else if (this.releaseWeight > 0 && elapsed > 0) {
        this.releaseWeight = Math.max(0, this.releaseWeight - elapsed * RELEASE_LAMBDA);
      }
      const angles = attentionAngles({
        targetYaw: this.lastYaw, bodyYaw: 0, weight: this.releaseWeight,
        lookAtAvailable: input.lookAtAvailable, headAvailable: input.headAvailable,
      });
      return {
        attentionId: chosen && !muted && !awayPriority ? chosen.target.attentionId : null,
        generation: chosen && !muted && !awayPriority ? chosen.target.generation : 0,
        expiresAt: null,
        bodyYawTarget: explicitFaceAway ? Math.PI : 0,
        remainingHeadYaw: angles.headYaw,
        spineYaw: angles.spineYaw,
        remainingHeadPitch: angles.headPitch,
        gazeWeight: this.releaseWeight,
        capability: muted || awayPriority ? 'degraded' : angles.capability,
        explicitFaceAway,
        movementYaw,
      };
    }

    const direction = this.resolve(chosen.target, input, now);
    if (!direction) {
      const empty = attentionAngles({ targetYaw: 0, weight: 0 });
      return {
        attentionId: chosen.target.attentionId,
        generation: chosen.target.generation,
        expiresAt: chosen.target.expiresAt,
        bodyYawTarget: 0,
        remainingHeadYaw: empty.headYaw,
        spineYaw: empty.spineYaw,
        remainingHeadPitch: empty.headPitch,
        gazeWeight: 0,
        capability: 'degraded',
        explicitFaceAway,
        movementYaw,
      };
    }
    this.lastYaw = direction.yaw;
    this.releaseWeight = 1;
    const angles = attentionAngles({
      targetYaw: direction.yaw,
      targetPitch: direction.pitch,
      bodyYaw: input.bodyYaw,
      lookAtAvailable: input.lookAtAvailable,
      headAvailable: input.headAvailable,
      bodyYawLimit: input.bodyYawLimit,
    });
    return {
      attentionId: chosen.target.attentionId,
      generation: chosen.target.generation,
      expiresAt: chosen.target.expiresAt,
      bodyYawTarget: direction.yaw,
      remainingHeadYaw: angles.headYaw,
      spineYaw: angles.spineYaw,
      remainingHeadPitch: angles.headPitch,
      gazeWeight: input.lookAtAvailable === false && input.headAvailable === false ? 0 : 1,
      capability: angles.capability,
      explicitFaceAway,
      movementYaw,
    };
  }

  private resolve(target: AttentionTarget, input: AttentionDirectorInput, now: number): ScreenDirection | null {
    if (target.kind === 'yaw') return Number.isFinite(target.yaw) ? { yaw: target.yaw } : null;
    const resolved = input.resolveScreenDirection?.(target, now);
    if (!resolved || !Number.isFinite(resolved.yaw)) return null;
    return resolved;
  }
}

export function yawDistance(a: number, b: number): number {
  return Math.abs(shortestAngleDelta(a, b));
}
