/**
 * 专用持物意图（v6.18）。
 *
 * `intents.ts` 已接近 300 行门禁，参照 `desk-intents.ts` 按域拆分；
 * 通用持物仍在 `intents.ts`，这里只放需要双手 / 特殊高度的手型。
 */
import type { ArmIntent } from '../../contracts';
import { palmInward } from './intents';

/** 看书：双手把书端在胸腹前，前臂向中线收拢，掌心相对 */
export const BOOK_HOLD_RIGHT: ArmIntent = {
  upper: [-0.34, -0.88, 0.24],
  lower: [0.32, 0.32, 0.88],
  palm: palmInward('right'),
};

export const BOOK_HOLD_LEFT: ArmIntent = {
  upper: [0.34, -0.88, 0.24],
  lower: [-0.32, 0.32, 0.88],
  palm: palmInward('left'),
};
