import * as THREE from 'three';

export interface StartGestureActionInput {
  mixer: THREE.AnimationMixer;
  idleAction: THREE.AnimationAction | null;
  previousGesture: THREE.AnimationAction | null;
  clip: THREE.AnimationClip;
  fadeSeconds?: number;
}

/**
 * v7.14：启动一次性手势。若上一条手势仍在播且不是同一 action，直接从旧手势交叉淡入，
 * 避免旧 action 以权重 1 残留并与待机/新手势叠加（连续点击时会把骨骼锁在错误姿态）。
 */
export function startGestureAction(input: StartGestureActionInput): THREE.AnimationAction {
  const { mixer, idleAction: idle, previousGesture: previous, clip } = input;
  const action = mixer.clipAction(clip);
  let from: THREE.AnimationAction | null = null;
  if (previous && previous !== action) from = previous;
  else if (!previous) from = idle;
  action.reset();
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.setEffectiveWeight(1);
  action.play();
  if (from && from !== action) {
    if (from === idle && !from.isRunning()) {
      from.reset();
      from.setLoop(THREE.LoopRepeat, Infinity);
      from.setEffectiveWeight(1);
      from.play();
    }
    from.crossFadeTo(action, input.fadeSeconds ?? 0.3, false);
  }
  return action;
}

/** v7.14：取消当前手势并平滑回待机（叠加反应/程序化手势抢占时调用，避免动作串在同一骨骼） */
export function cancelGestureAction(input: {
  idleAction: THREE.AnimationAction | null;
  gesture: THREE.AnimationAction;
  fadeSeconds?: number;
}): void {
  const { idleAction: idle, gesture } = input;
  const fadeSeconds = input.fadeSeconds ?? 0.18;
  if (!idle) {
    gesture.fadeOut(fadeSeconds);
    return;
  }
  idle.reset();
  idle.setLoop(THREE.LoopRepeat, Infinity);
  idle.clampWhenFinished = false;
  idle.setEffectiveWeight(1);
  idle.play();
  if (gesture !== idle) gesture.crossFadeTo(idle, fadeSeconds, false);
}
