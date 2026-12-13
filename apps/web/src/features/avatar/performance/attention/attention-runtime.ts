import type { AttentionDecision, AttentionTarget } from '@wbfm/shared/schemas';
import { AttentionDirector, type ScreenDirection } from './director';
import { attentionAngles, type AttentionAngles } from '../gaze';
import type { TurnState } from '../turn';

export interface AttentionTurnInput {
  now: number;
  dt: number;
  sleeping: boolean;
  bodyYaw: number;
  lookAtAvailable: boolean;
  headAvailable: boolean;
  bodyYawLimit?: number;
  movementYaw?: number;
}

/** pet 专属：Director 唯一仲裁，TurnState 只执行这里给出的一个目标。 */
export class VrmAttentionRuntime {
  private readonly director = new AttentionDirector();
  private resolver: ((target: AttentionTarget, now: number) => ScreenDirection | null) | null = null;
  private decision: AttentionDecision | null = null;
  private resolved: AttentionAngles | null = null;
  private resolvedPitch: { attentionId: string; pitch: number } | null = null;
  private active = false;
  private explicitAway = false;
  private movement = 0;

  get enabled(): boolean { return this.active; }
  get current(): AttentionDecision | null { return this.decision; }
  get attentionYaw(): number | null { return this.decision?.bodyYawTarget ?? null; }
  get movementYaw(): number { return this.decision?.movementYaw ?? this.movement; }
  get headAngles(): AttentionAngles | null { return this.resolved; }

  setTarget(target: AttentionTarget, resolver?: (target: AttentionTarget, now: number) => ScreenDirection | null): boolean {
    const accepted = this.director.upsert(target);
    if (accepted || this.active) this.active = true;
    if (resolver) this.resolver = resolver;
    return accepted;
  }

  clear(source?: AttentionTarget['source']): void {
    if (source) this.director.clear(source);
    else this.director.clearAll();
  }

  disable(): void {
    this.active = false;
    this.decision = null;
    this.resolved = null;
    this.explicitAway = false;
    this.director.clearAll();
  }

  setFaceAway(away: boolean): boolean {
    this.explicitAway = away;
    return this.active;
  }

  prepareTurn(turn: TurnState, input: AttentionTurnInput): void {
    if (!this.active) return;
    this.movement = Number.isFinite(input.movementYaw) ? input.movementYaw! : this.movement;
    this.decision = this.director.select({
      now: input.now,
      dt: input.dt,
      bodyYaw: input.bodyYaw,
      sleeping: input.sleeping,
      explicitFaceAway: this.explicitAway,
      movementYaw: this.movement,
      lookAtAvailable: input.lookAtAvailable,
      headAvailable: input.headAvailable,
      bodyYawLimit: input.bodyYawLimit,
      resolveScreenDirection: (target, now) => {
        const direction = this.resolver?.(target, now) ?? null;
        this.resolvedPitch = direction && Number.isFinite(direction.pitch)
          ? { attentionId: target.attentionId, pitch: direction.pitch! } : null;
        return direction;
      },
    });
    turn.setTargetYaw(this.decision.bodyYawTarget);
    // 不在静音/释放完成时自动 disable：privacy/sleep 清除后还要恢复低优先级候选。
  }

  resolve(frame: { delta: number }, gazeWeight: number, lookAt: boolean, head: boolean, limit?: number): void {
    if (!this.active || !this.decision) { this.resolved = null; return; }
    const decision = this.decision;
    if (decision.attentionId !== null) {
      const angles = attentionAngles({
        targetYaw: decision.bodyYawTarget,
        targetPitch: this.resolvedPitch?.attentionId === decision.attentionId ? this.resolvedPitch.pitch : 0,
        bodyYaw: frame.delta, lookAtAvailable: lookAt, headAvailable: head, bodyYawLimit: limit,
      });
      const weight = decision.gazeWeight * gazeWeight;
      this.resolved = weight <= 0 ? null : {
        ...angles,
        headYaw: angles.headYaw * weight,
        headPitch: angles.headPitch * weight,
        spineYaw: angles.spineYaw * weight,
      };
      return;
    }
    const weight = gazeWeight; // decision 的剩余角已包含 release/mute 权重
    this.resolved = decision.gazeWeight <= 0 || (!lookAt && !head) ? null : {
      headYaw: decision.remainingHeadYaw * weight,
      headPitch: decision.remainingHeadPitch * weight,
      spineYaw: decision.spineYaw * weight,
      capability: decision.capability, truncated: false, bodyUnreachable: false,
    };
  }
}
