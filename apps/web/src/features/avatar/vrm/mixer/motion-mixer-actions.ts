/** MotionMixer 回待机/取景采样/directive 抢占 helper（从 vrm-motion-mixer.ts 外提，守 260 行预警） */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { MotionEntry } from '../../motion/motion-segments';
import { allEntryClips } from '../../motion/motion-clips';
import { sampleAnimatedBounds } from '../../motion/motion-fit-sampler';
import type { DirectiveActionChannel } from '../../motion/directive/directive-action-channel';
import type { HoldMotionScheduler } from '../../motion/motion-hold';

export function returnMixerToIdle(
  idle: THREE.AnimationAction | null,
  from: THREE.AnimationAction | null,
): void {
  if (!idle) {
    from?.fadeOut(0.3);
    return;
  }
  idle.reset();
  idle.setLoop(THREE.LoopRepeat, Infinity);
  idle.setEffectiveWeight(1);
  idle.play();
  if (!from) return;
  if (from === idle) {
    // 手势/长按复用了待机 action：直接恢复循环即可
    idle.clampWhenFinished = false;
    return;
  }
  from.crossFadeTo(idle, 0.55, false);
}

export function primeMixerForFit(
  mixer: THREE.AnimationMixer,
  vrm: VRM,
  entries: MotionEntry[],
  prevAction: THREE.AnimationAction | null,
): { min: THREE.Vector3; max: THREE.Vector3 } | null {
  prevAction?.stop();
  const bounds = sampleAnimatedBounds(mixer, vrm, allEntryClips(entries));
  if (prevAction) {
    prevAction.reset();
    prevAction.setLoop(THREE.LoopRepeat, Infinity);
    prevAction.play();
  }
  return bounds;
}

export function playMixerDirectiveClip(params: {
  directive: DirectiveActionChannel;
  hold: HoldMotionScheduler;
  currentIdleAction: THREE.AnimationAction | null;
  gestureAction: THREE.AnimationAction | null;
  onGestureCleared: () => void;
  requestKey: string;
  assetId: string;
  clip: THREE.AnimationClip;
  options?: { loop?: boolean; fadeMs?: number };
}): boolean {
  const { directive, hold, currentIdleAction, requestKey, assetId, clip, options = {} } = params;
  directive.stop();
  const holdAction = hold.cancel();
  if (holdAction && holdAction !== currentIdleAction) {
    holdAction.fadeOut(0.15);
    holdAction.stop();
  }
  const touch = params.gestureAction;
  params.onGestureCleared();
  if (touch && touch !== currentIdleAction) {
    touch.fadeOut(0.15);
    touch.stop();
  }
  return directive.play(requestKey, assetId, clip, options);
}
