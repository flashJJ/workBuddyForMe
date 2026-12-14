import type { PetPerformanceCommand } from '@wbfm/shared/schemas';
import { petSlotToPoint } from '../stage-points';

/** 整条命令里的槽位引用（sequence 预检，避免演到一半才失败） */
export function unknownSlotOf(command: PetPerformanceCommand): string | null {
  const check = (action: PetPerformanceCommand): string | null => {
    if (action.kind === 'prop') {
      return action.slot && !petSlotToPoint(action.slot) ? action.slot : null;
    }
    if (action.kind === 'move' && 'slot' in action.to) {
      return petSlotToPoint(action.to.slot) ? null : action.to.slot;
    }
    return null;
  };
  if (command.kind === 'sequence') {
    for (const item of command.items) {
      const slot = check(item.directive);
      if (slot) return slot;
    }
    return null;
  }
  if (command.kind === 'scene') return null;
  return check(command);
}
