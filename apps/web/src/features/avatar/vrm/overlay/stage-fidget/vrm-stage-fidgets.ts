import type { VrmAnimationRuntime } from '../../../animation/adapters/vrm';
import { LimbFidgetSchedule } from '../../../animation/arms/limb-fidget';
import { applyStageArmFidget } from '../../../animation/arms/stage-fidget';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmStageStance } from './vrm-stage-stance';

/** 舞台固定站姿与低频四肢动作的唯一协调者；行为接管腿部时站姿自动让位。 */
export class VrmStageFidgets {
  private readonly stance = new VrmStageStance();
  private readonly schedule = new LimbFidgetSchedule();
  private on = false;

  setEnabled(on: boolean): void {
    this.on = on;
    this.stance.setEnabled(on);
    if (!on) this.schedule.reset();
  }

  get enabled(): boolean { return this.on; }

  applyStance(bones: Map<string, NormalizedBoneRef>, claimed: boolean): void {
    this.stance.apply(bones, claimed);
  }

  update(
    now: number,
    blocked: boolean,
    anim: VrmAnimationRuntime,
    bones: Map<string, NormalizedBoneRef>,
    frameYaw: number,
  ): void {
    if (!this.on) return;
    const fidget = this.schedule.sample(now, blocked);
    this.stance.setFidget(fidget.kind === 'weight'
      ? { side: fidget.side, weight: fidget.weight } : null);
    applyStageArmFidget(anim, bones, frameYaw, fidget, blocked);
  }
}
