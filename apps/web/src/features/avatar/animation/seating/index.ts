/** 坐姿子域入口（高度锚点 / 脚踝端点目标 / 坐垫尺寸） */
export {
  DEFAULT_DROP_RATIO,
  computeSeatPlacement,
  computeSeatProp,
  SEAT_FOOT_CLEARANCE_RATIO,
  type SeatAnchor,
  type SeatFootTargets,
  type SeatMode,
  type SeatPlacement,
  type SeatPropSpec,
  type SeatRig,
  type SeatVec3,
} from './seat';
export {
  computeChairPlacement,
  validateSeatTarget,
  type ChairPlacement,
  type ChairSeatRig,
  type SeatTarget,
} from './target';
export { planSeatApproach, type SeatApproachInput, type SeatApproachPlan } from './approach';
export {
  EDGE_LEAN_BASE_RAD,
  EDGE_LEAN_FADE_S,
  EDGE_LEAN_MASK,
  EDGE_LEAN_MAX_RAD,
  EDGE_LEAN_SAFE_REACH_RATIO,
  EDGE_SEAT_SAFE_REACH_RATIO,
  canSitOnWindowEdge,
  computeEdgeLeanPlacement,
  mapWindowAnchorToEdgePose,
  type EdgeLeanFallback,
  type EdgeLeanPlacement,
  type EdgeLeanRig,
  type EdgeLeanTarget,
  type WindowEdgeContactPose,
  type WindowEdgeLeanDirection,
  type WindowEdgeLeanPose,
  type WindowEdgeSeatPose,
  type WindowEdgeSitPose,
} from './window-edge';
export {
  SeatSequence,
  type SeatSequenceCommand,
  type SeatSequenceCommandType,
  type SeatSequenceObservation,
  type SeatSequenceOptions,
  type SeatSequencePhase,
} from './sequence';
