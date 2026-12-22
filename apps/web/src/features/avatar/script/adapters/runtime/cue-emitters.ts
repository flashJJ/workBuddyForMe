import {
  pickPetLine,
  type ExpressionTag,
  type PetLinePoolId,
  type ScriptLookTarget,
} from '@wbfm/shared/schemas';
import { LOOK_DIRECTIONS } from '../../../animation';
import {
  DEFAULT_EXPRESSION_HOLD_MS,
  DEFAULT_LINE_MS,
  type VrmCueAdapterOptions,
} from './vrm-adapter-options';

/** holdMs=0 对应旧 executor 的 setExpression（常驻），否则走临时表情 */
export function expressionCue(
  options: VrmCueAdapterOptions,
  tag: ExpressionTag,
  holdMs?: number,
): void {
  if (holdMs === 0) {
    options.controller.setExpression?.(tag);
    return;
  }
  options.controller.flashExpression(tag, holdMs ?? DEFAULT_EXPRESSION_HOLD_MS);
}

export function lookCue(
  options: VrmCueAdapterOptions,
  target: ScriptLookTarget,
  weight = 1,
): void {
  const controller = options.controller;
  if (!controller.setGaze) return;
  if (target === 'pointer') {
    const pointer = options.getPointer?.();
    if (pointer) {
      controller.setGaze(pointer.x * weight, pointer.y * weight);
      return;
    }
  }
  const [x, y] = LOOK_DIRECTIONS[target];
  controller.setGaze(x * weight, y * weight);
}

export function lineCue(
  options: VrmCueAdapterOptions,
  pool: PetLinePoolId,
  ms: number | undefined,
  random: () => number,
): void {
  options.showSubtitle?.(pickPetLine(pool, random()), ms ?? DEFAULT_LINE_MS);
}

export function speakCue(
  options: VrmCueAdapterOptions,
  text: string | undefined,
  pool: PetLinePoolId | undefined,
  tts: boolean | undefined,
  random: () => number,
): void {
  if (text) {
    options.speakText?.(text, tts ?? true);
    return;
  }
  if (pool) {
    lineCue(options, pool, undefined, random);
    return;
  }
  console.warn('[VrmCueAdapter] speak 缺少 text/pool');
}
