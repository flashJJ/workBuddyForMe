import type { DatabaseInstance } from '@wbfm/database';
import { recordMilestone } from '../../services/base/milestones';

/** v7.14：首次成功听到她说话记里程碑；旁路失败不阻断合成 */
export function markVoiceHeard(db: DatabaseInstance): void {
  try {
    recordMilestone(db, 'firstVoiceHeardAt');
  } catch {
    // 里程碑仅用于 TTFV 统计，失败忽略
  }
}
