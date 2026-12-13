/** 坐姿子域入口（高度锚点 / 脚踝端点目标 / 坐垫尺寸） */
export {
  DEFAULT_DROP_RATIO,
  computeSeatPlacement,
  computeSeatProp,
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
  SeatSequence,
  type SeatSequenceCommand,
  type SeatSequenceCommandType,
  type SeatSequenceObservation,
  type SeatSequenceOptions,
  type SeatSequencePhase,
} from './sequence';
