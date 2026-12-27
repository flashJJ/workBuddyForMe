/** 桌宠可见内容框 / 伪窗口几何子域入口 */
export {
  normalizePetContentRect,
  PET_PSEUDO_EDGE_MARGIN,
  PET_PSEUDO_MAX_HEIGHT_RATIO,
  PET_PSEUDO_MAX_WIDTH_RATIO,
  PET_PSEUDO_MIN_RATIO,
  resolvePetPseudoWindow,
} from './pseudo-window';
export type { PetStageRect } from './pseudo-window';
export { usePetContentBox } from './use-pet-content-box';
