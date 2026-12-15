import { pickMotionGesture, pickTapGesture, type ProceduralGestureKind } from '../../performance/gesture';

interface TapReactionHost {
  playReaction(id: string): boolean;
  motionDuration(id: string): number;
  playReactionTimed(id: string, durationMs: number): boolean;
  poolSize: number;
  playRandomGesture(): boolean;
  playGesture(id: ProceduralGestureKind): void;
  nudgeHead(): void;
  blink(): void;
}

/** 点击的旧优先级：触摸反应 → 池内手势 → 内部 MOTION → 程序化 Gesture。 */
export function playVrmTapReaction(host: TapReactionHost): void {
  const reacted = host.playReaction('motion.react-flinch');
  if (!reacted && host.poolSize > 1 && host.playRandomGesture()) return;
  const motionId = pickMotionGesture();
  const duration = host.motionDuration(motionId);
  if (!reacted && duration > 0 && host.playReactionTimed(motionId, duration)) {
    host.blink();
    return;
  }
  if (!reacted) host.playGesture(pickTapGesture());
  host.nudgeHead();
  host.blink();
}
