import type { ScriptLookTarget } from '@wbfm/shared/schemas';
import type { BehaviorRunner, RunnerSnapshot } from '../behavior';
import type { RootOffset, TrackDefinition } from '../contracts';
import type { ComposeTrack } from '../composer';
import type { BehaviorClaim } from './behavior-claims';

export interface MorphFrameTrack {
  channels: Readonly<Record<string, number>>;
  weight?: number;
}

export interface LookFrameTrack {
  target: ScriptLookTarget;
  weight?: number;
}

/** 一次 runner 推进后的不可变输入；compose 不得再读 runner 的新阶段。 */
export interface RunnerFrame {
  active: boolean;
  snapshot: Readonly<RunnerSnapshot>;
  root: Readonly<RootOffset>;
  tracks: readonly ComposeTrack[];
  morph: readonly MorphFrameTrack[];
  look: readonly LookFrameTrack[];
  claims: readonly BehaviorClaim[];
}

export interface CollectRunnerFrameContext {
  sampleRoot(motion: string, out: RootOffset, elapsedMs: number): void;
  resolve(
    track: TrackDefinition,
    weight: number,
    elapsedMs: number,
    totalElapsedMs: number,
  ): ComposeTrack | null;
  collectBones(track: ComposeTrack): void;
}

function freezeClaims(claims: BehaviorClaim[]): readonly BehaviorClaim[] {
  return Object.freeze(claims.map((claim) => Object.freeze({ ...claim })));
}

/** 单次遍历当前阶段轨道：root/morph/look 与可合成 bone 轨道只在这里消费一次。 */
export function collectRunnerFrame(
  runner: BehaviorRunner,
  ctx: CollectRunnerFrameContext,
): RunnerFrame {
  const active = runner.active;
  const snapshot = Object.freeze({ ...runner.snapshot });
  const root: RootOffset = { y: 0, yaw: 0, roll: 0 };
  const tracks: ComposeTrack[] = [];
  const morph: MorphFrameTrack[] = [];
  const look: LookFrameTrack[] = [];
  const claims: BehaviorClaim[] = [];
  const weight = active ? snapshot.weight : 0;
  const elapsed = snapshot.phaseElapsedMs;
  const totalElapsed = snapshot.elapsedMs;

  if (active) {
    for (const track of runner.tracks) {
      if (track.kind === 'root') {
        ctx.sampleRoot(track.motion, root, elapsed);
        continue;
      }
      if (track.kind === 'morph') {
        morph.push(Object.freeze({ channels: track.channels, weight: track.weight }));
        continue;
      }
      if (track.kind === 'look') {
        look.push(Object.freeze({ target: track.target, weight: track.weight }));
        continue;
      }
      if (track.kind === 'pose' || track.kind === 'motion') {
        if (weight > 0 && snapshot.id !== null) {
          claims.push({ ref: track.kind === 'pose' ? track.pose : track.motion, mask: track.mask, weight: weight * (track.weight ?? 1) });
        }
        const composed = ctx.resolve(track, weight, elapsed, totalElapsed);
        if (composed) {
          tracks.push(composed);
          ctx.collectBones(composed);
        }
      }
    }
    root.y *= weight;
    root.yaw *= weight;
    root.roll *= weight;
  }

  return {
    active,
    snapshot,
    root: Object.freeze(root),
    tracks: Object.freeze(tracks),
    morph: Object.freeze(morph),
    look: Object.freeze(look),
    claims: freezeClaims(claims),
  };
}
