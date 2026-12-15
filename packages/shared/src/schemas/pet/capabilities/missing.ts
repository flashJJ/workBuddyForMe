/**
 * v6.3 M0：指令引用的能力是否在清单内。
 *
 * 结果去重保序；调用方据此回执 `unknown_capability`，
 * 不在这里静默降级或猜测替代 id（候选推荐属于 P1-3）。
 */

import { isVrmaMotionReference } from '../../media/motion-asset';
import type { Cue } from '../../script/cues';
import type { PetPerformanceAction, PetPerformanceCommand } from '../performance/directives';
import type { PetCapabilityManifest } from './schema';

export const MISSING_CAPABILITY_KINDS = [
  'motion',
  'pose',
  'prop',
  'seat',
  'scene',
  'camera',
  'lighting',
  'expression',
] as const;
export type MissingCapabilityKind = (typeof MISSING_CAPABILITY_KINDS)[number];

export interface MissingCapability {
  kind: MissingCapabilityKind;
  id: string;
}

/** 指令里引用了清单外的能力 → 调用方回执 unknown_capability */
export function findMissingCapabilities(
  command: PetPerformanceCommand,
  manifest: PetCapabilityManifest,
): MissingCapability[] {
  const missing: MissingCapability[] = [];
  const seen = new Set<string>();
  const motionIds = new Set(manifest.motions.map((item) => item.id));
  const poseIds = new Set(manifest.poses);
  const propIds = new Set(manifest.props.map((item) => item.id));
  const seatIds = new Set(manifest.props.filter((item) => item.seat === true).map((item) => item.id));
  const sceneIds = new Set(manifest.scenes.map((item) => item.id));
  const expressionIds = new Set<string>(manifest.expressions);
  const cameraIds = new Set<string>(manifest.stage.camera);
  const lightingIds = new Set<string>(manifest.stage.lighting);
  const push = (kind: MissingCapabilityKind, id: string): void => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({ kind, id });
  };

  const checkAction = (action: PetPerformanceAction): void => {
    switch (action.kind) {
      case 'say':
        if (action.expression && !expressionIds.has(action.expression)) {
          push('expression', action.expression);
        }
        return;
      case 'expression':
        if (!expressionIds.has(action.tag)) push('expression', action.tag);
        return;
      case 'motion': {
        // vrma:/motion:<fileRef> 是动态目录引用；这里没有目录，不能提前判缺失。
        // procedural: 只是显式别名，规范化后仍须命中现有清单。
        const proceduralId = action.id.startsWith('procedural:')
          ? action.id.slice('procedural:'.length).trim()
          : action.id;
        const legacyFileRef = action.id.startsWith('motion:') && action.id.length > 'motion:'.length;
        if (!isVrmaMotionReference(action.id) && !legacyFileRef && !motionIds.has(proceduralId)) {
          push('motion', action.id);
        }
        return;
      }
      case 'pose':
        if (!poseIds.has(action.id)) push('pose', action.id);
        return;
      case 'prop':
        if (!propIds.has(action.prop)) push('prop', action.prop);
        else if (action.action === 'sit' && !seatIds.has(action.prop)) push('seat', action.prop);
        return;
      case 'camera':
        if (!cameraIds.has(action.preset)) push('camera', action.preset);
        return;
      case 'lighting':
        if (!lightingIds.has(action.preset)) push('lighting', action.preset);
        return;
      case 'move':
        return;
    }
  };

  const checkCue = (cue: Cue): void => {
    switch (cue.kind) {
      case 'motion':
        if (!motionIds.has(cue.motion)) push('motion', cue.motion);
        return;
      case 'pose':
        if (!poseIds.has(cue.preset)) push('pose', cue.preset);
        return;
      case 'prop':
        if (!propIds.has(cue.prop)) push('prop', cue.prop);
        else if (cue.action === 'sit' && !seatIds.has(cue.prop)) push('seat', cue.prop);
        return;
      case 'expression':
        if (!expressionIds.has(cue.tag)) push('expression', cue.tag);
        return;
      case 'camera':
        if (!cameraIds.has(cue.preset)) push('camera', cue.preset);
        return;
      case 'branch':
        cue.then.forEach(checkCue);
        (cue.else ?? []).forEach(checkCue);
        return;
      case 'sequence':
        for (const step of cue.steps) {
          if (step.motion && !motionIds.has(step.motion)) push('motion', step.motion);
          if (step.pose && !poseIds.has(step.pose)) push('pose', step.pose);
        }
        return;
      default:
        return;
    }
  };

  if (command.kind === 'sequence') {
    for (const item of command.items) checkAction(item.directive);
    return missing;
  }
  if (command.kind === 'scene') {
    if ('sceneId' in command && !sceneIds.has(command.sceneId)) push('scene', command.sceneId);
    if ('beats' in command) command.beats.forEach((beat) => checkCue(beat.cue));
    return missing;
  }
  checkAction(command);
  return missing;
}
