/** 右手单臂持物/表情意图（掌心法线由 intents-ops 的 palmInward 统一）。 */
import type { ArmIntent } from '../../contracts';
import { palmInward } from './intents-ops';

/** 托腮（仅右手）：前臂上折，掌心朝向面部 */
export const CHIN_REST_RIGHT: ArmIntent = {
  upper: [-0.12, -0.95, 0.2],
  lower: [0.18, 0.92, 0.4],
  palm: [0.2, 0.15, -0.95],
};

/** 持杯（仅右手）：手抬到髋前，掌心朝前，杯身落在掌前 */
export const PROP_HOLD_RIGHT: ArmIntent = {
  upper: [-0.35, -0.9, 0.2],
  lower: [0.12, -0.75, 0.65],
  palm: [0, 0, 1],
};

/** v6.6 托杯：前臂前平举、掌心朝上，杯底落在掌心 */
export const CUP_SUPPORT_RIGHT: ArmIntent = {
  upper: [-0.3, -0.9, 0.25],
  lower: [0.12, 0.1, 0.96],
  palm: [0, 1, 0.12],
};

/** v6.6 握花茎：手在胸腹前、掌心朝内，花茎穿过拳心 */
export const STEM_GRIP_RIGHT: ArmIntent = {
  upper: [-0.28, -0.9, 0.25],
  lower: [0.1, 0.35, 0.93],
  palm: palmInward('right'),
};

/** v6.6 看手机：前臂抬到胸腹之间，掌心朝内 */
export const PHONE_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.88, 0.2],
  lower: [0.15, 0.5, 0.85],
  palm: palmInward('right'),
};

/** v6.6 举麦克风：手抬到嘴前，掌心朝内 */
export const MIC_HOLD_RIGHT: ArmIntent = {
  upper: [-0.22, -0.86, 0.3],
  lower: [0.18, 0.78, 0.6],
  palm: palmInward('right'),
};

/** v6.10 拿水瓶：前臂较直、瓶身竖直，掌心朝内 */
export const BOTTLE_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.9, 0.22],
  lower: [0.12, 0.62, 0.62],
  palm: palmInward('right'),
};

/** v6.10 握伞：前臂近水平，拳孔轴竖直穿过伞杆；v6.18 掌心朝内偏后，避免伞杆挡住拳形（B-120） */
export const UMBRELLA_HOLD_RIGHT: ArmIntent = {
  upper: [-0.55, -0.82, 0.12],
  lower: [-0.34, -0.3, 0.89],
  palm: [1, 0, -0.25],
};

/** v6.10 持扇：手抬到胸腹之间，扇面朝前 */
export const FAN_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.86, 0.24],
  lower: [0.22, 0.42, 0.88],
  palm: palmInward('right'),
};

/** v6.10 捏纸/信件：手在胸腹前，拇指与食指捏住纸边 */
export const PAPER_HOLD_RIGHT: ArmIntent = {
  upper: [-0.32, -0.9, 0.2],
  lower: [0.08, -0.35, 0.92],
  palm: palmInward('right'),
};

/** 打哈欠（仅右手）：手背掩口，掌心朝向面部 */
export const YAWN_RIGHT: ArmIntent = {
  upper: [-0.1, -0.9, 0.28],
  lower: [0.12, 0.9, 0.35],
  palm: [0.15, 0.1, -0.95],
};

/** 干饭送口（仅右手）：前臂抬到嘴边，掌心朝向面部 */
export const EAT_BITE_RIGHT: ArmIntent = {
  upper: [-0.25, -0.85, 0.3],
  lower: [0.12, 0.82, 0.5],
  palm: [0.1, 0.2, -0.97],
};
