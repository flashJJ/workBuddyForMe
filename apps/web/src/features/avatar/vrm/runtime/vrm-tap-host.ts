import type { TapReactionHost } from './vrm-tap-action-pool';
import type { ProceduralGestureKind } from '../../performance/gesture';
import type { MotionEntry } from '../../motion/motion-segments';

export interface VrmTapHostDeps {
  pose: {
    motionDuration(id: string): number;
    playReaction(id: string, durationMs: number): boolean;
    stopReaction(): void;
    playGesture(kind: ProceduralGestureKind): void;
    nudgeHead(): void;
  };
  mixer: {
    gestureEntries: readonly MotionEntry[];
    cancelGesture(fadeSeconds?: number): void;
    cancelHold(fadeSeconds?: number): void;
    playGestureClip(clip: MotionEntry['loopClip']): boolean;
  };
  /** v7.34：内置 VRMA 点击播放（VRM 指令播放器）；缺省时不进入候选池。 */
  playBuiltinVrma?: (id: string) => boolean;
  blink(): void;
}

/**
 * v7.14：点击动作宿主协调层。
 * 三个通道（叠加反应 / 混音器一次手势 / 程序化头部手势）互斥：新动作抢占前先收掉另一通道，
 * 避免连续点击时多个动作串在同一骨骼上，导致手臂锁死在绑定/末尾姿态。
 */
export function createVrmTapReactionHost(deps: VrmTapHostDeps): TapReactionHost {
  return {
    motionDuration: (id) => deps.pose.motionDuration(id),
    playReactionTimed: (id, duration) => {
      deps.mixer.cancelGesture();
      deps.mixer.cancelHold();
      return deps.pose.playReaction(id, duration);
    },
    importedGestureEntries: () => deps.mixer.gestureEntries,
    playImportedClip: (clip) => {
      deps.pose.stopReaction();
      deps.mixer.cancelHold();
      return deps.mixer.playGestureClip(clip);
    },
    ...(deps.playBuiltinVrma ? {
      playBuiltinVrma: (id: string) => {
        deps.pose.stopReaction();
        return deps.playBuiltinVrma!(id);
      },
    } : {}),
    playGesture: (kind) => {
      deps.mixer.cancelGesture();
      deps.mixer.cancelHold();
      deps.pose.stopReaction();
      deps.pose.playGesture(kind);
    },
    nudgeHead: () => deps.pose.nudgeHead(),
    blink: deps.blink,
  };
}
