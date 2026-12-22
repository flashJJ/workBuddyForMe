/** 剧本调试面板分组与 cue 文案模型（批次 19 从 script-debug-panel.tsx 外提，守 260 行预警） */
import type { Cue } from '@wbfm/shared/schemas';

export const POLL_MS = 300;
export const LOG_LIMIT = 12;
export const GROUP_ORDER = ['gen', 'pool', 'moment', 'touch', 'ambient', 'state'] as const;

export function groupOf(sceneId: string): string {
  return sceneId.split('.')[0] ?? sceneId;
}

export function cueLabel(cue: Cue): string {
  switch (cue.kind) {
    case 'pose':
      return `pose:${cue.preset}`;
    case 'gesture':
      return `gesture:${cue.gesture}`;
    case 'motion':
      return `motion:${cue.motion.replace(/^(?:motion\.|procedural:)/, '').replace(/^motion:/, 'file:')}`;
    case 'behavior':
      return `behavior:${cue.behavior.replace(/^behavior\./, '')}`;
    case 'prop':
      return `prop:${cue.prop}/${cue.action}`;
    case 'expression':
      return `expr:${cue.tag}`;
    case 'look':
      return `look:${cue.target}`;
    case 'line':
      return `line:${cue.pool}`;
    case 'speak':
      return `speak:${cue.text ?? cue.pool ?? ''}`;
    case 'wait':
      return `wait:${cue.ms}ms`;
    case 'branch':
      return 'branch';
    default:
      return cue.kind;
  }
}
