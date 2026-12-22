import type { Cue } from '../cues';

/** 该 cue 是否使用了 v2 才有的能力（用于 schema 版本门禁） */
export function cueRequiresV2(cue: Cue): boolean {
  switch (cue.kind) {
    case 'sequence':
    case 'camera':
      return true;
    case 'scale':
      return true;
    case 'motion':
      return cue.direction !== undefined;
    case 'move':
      return cue.to !== undefined || cue.facing !== undefined || cue.speed !== undefined;
    case 'prop':
      return (
        cue.pair !== undefined ||
        (cue.action !== 'attach' &&
          cue.action !== 'detach' &&
          cue.action !== 'show' &&
          cue.action !== 'hide')
      );
    case 'branch':
      return (
        cue.then.some((child) => cueRequiresV2(child)) ||
        (cue.else?.some((child) => cueRequiresV2(child)) ?? false)
      );
    default:
      return false;
  }
}

/** 场景级 v2 能力（用于 schema 版本门禁） */
export function sceneRequiresV2(scene: {
  showType?: unknown;
  cast?: unknown;
  stage?: unknown;
  guests?: unknown;
  director?: unknown;
  acts?: unknown;
  beats: readonly { cue: Cue }[];
}): string | null {
  if (scene.showType !== undefined) return 'showType';
  if (scene.cast !== undefined) return 'cast';
  if (scene.stage !== undefined) return 'stage';
  if (scene.guests !== undefined) return 'guests';
  if (scene.director !== undefined) return 'director';
  if (scene.acts !== undefined) return 'acts';
  for (const beat of scene.beats) {
    if (cueRequiresV2(beat.cue)) return beat.cue.kind;
  }
  return null;
}
