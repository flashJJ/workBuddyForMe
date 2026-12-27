/** 桌宠可见内容框 / 伪窗口几何子域入口 */
export {
  normalizePetContentRect,
  normalizePetPseudoWindow,
  PET_OVERLAY_BASE_WIDTH,
  PET_OVERLAY_MAX_SCALE,
  PET_OVERLAY_MIN_SCALE,
  PET_PSEUDO_EDGE_MARGIN,
  PET_PSEUDO_MAX_HEIGHT_RATIO,
  PET_PSEUDO_MAX_WIDTH_RATIO,
  PET_PSEUDO_MIN_RATIO,
  petOverlayPx,
  resolvePetOverlayScale,
  resolvePetPseudoWindow,
} from './pseudo-window';
export type { PetStageRect } from './pseudo-window';
export { usePetContentBox } from './use-pet-content-box';
