/** v7.67 M2：服务端观察分析域（本地优先视觉解析、strict 输出、降级兜底与审计）。 */
export {
  resolveObservationVisionTarget,
  selectObservationVisionTarget,
  type ObservationVisionCandidate,
  type ObservationVisionTarget,
} from './vision-target';
export {
  OBSERVATION_VISION_SYSTEM_PROMPT,
  OBSERVATION_VISION_USER_PROMPT,
  buildObservationSceneBlock,
  parseObservationVisionOutput,
  type ObservationVisionParseResult,
} from './prompt';
export { buildFallbackScene, buildVisionScene, type ObservationSceneBase } from './scene';
export {
  createObservationAnalyzer,
  type ObservationAnalyzer,
  type ObservationAnalyzerOptions,
  type ObservationVisionInvokeInput,
} from './analyze';
export { getObservationRuntimeStatus } from './observation-status';
