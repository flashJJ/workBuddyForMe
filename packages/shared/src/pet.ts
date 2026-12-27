/**
 * 桌宠（M4 伴身）主进程 ↔ 渲染进程契约。
 *
 * 架构要点（见 docs/plan/v1.0/06-桌宠伴身方案.md）：
 * - 主窗保持唯一 chat/stream 订阅者与唯一 AudioContext；
 * - 桌宠窗是「瘦终端」：无麦克风、无聊天请求，表现数据全部经 IPC 中继；
 * - 主进程只做单窗转发，不缓存表现事件。
 *
 * 本文件为 @wbfm/shared/pet 公开 barrel；v7.35 M2 起事件/命中轮廓净化纯函数在
 * ./pet/sanitize/event-sanitize，文件尾再导出保持公开面不变。
 */
export {
  PET_CHAT_PROMPT_KEYS,
  PET_CHAT_REQUEST_CHANNEL,
  PET_CHAT_TITLE,
  PET_QUICK_ACTIONS,
  isPetChatPromptKey,
  normalizeAvatarModelId,
} from './schemas/pet';
export type { PetChatPromptKey, PetQuickAction } from './schemas/pet';
/** v6.3 M1：桌宠表演指令通道与请求/回执类型 */
export {
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_CHANNEL,
  PET_DIRECTIVE_READY_CHANNEL,
  PET_DIRECTIVE_RECEIPT_CHANNEL,
  PET_DIRECTIVE_REQUEST_CHANNEL,
  PET_DIRECTIVE_TIMEOUT_MARGIN_MS,
  PET_DIRECTIVE_TIMEOUT_MS,
  PET_PERFORM_REQUEST_TIMEOUT_MS,
  PET_RIG_QUERY_CHANNEL,
  PET_RIG_REPORT_CHANNEL,
  directiveTimeoutMs,
} from './pet/directive';
export type { PetPerformanceReceipt, PetPerformanceRequest } from './schemas/pet/performance';
/** v6.4 M0：语音出口、私聊窗 query 与跨窗广播契约（子域 barrel 直出，避免主 barrel 超行数） */
export * from './pet/window';
/** v6.3 M4：桌宠字幕优先级与舞台说明过滤 */
export {
  isStageDirectionFragment,
  resolvePetSubtitle,
  stripStageDirections,
  type PetSubtitleInput,
} from './pet/subtitle';
export {
  PET_COMFORT_SIZE_SCALE,
  PET_FIRST_INTERACTION_KINDS,
  PET_OPACITY_MAX,
  PET_OPACITY_MIN,
  PET_PRESENCE_SENSITIVITIES,
  PET_PRESENCE_STATES,
  PET_PRIVACY_MODES,
  PET_SCALE_MAX,
  PET_SCALE_MIN,
  sanitizePetComfortSettings,
  sanitizePetFirstInteraction,
  sanitizePetPresenceEvent,
  sanitizePetPresenceSettings,
  sanitizePetPrivacyMode,
} from './pet/presence';
export type {
  PetActivitySample,
  PetComfortSettings,
  PetComfortSize,
  PetFirstInteraction,
  PetFirstInteractionKind,
  PetPresenceEvent,
  PetPresenceSettings,
  PetPresenceSensitivity,
  PetPresenceState,
  PetPrivacyMode,
} from './pet/presence';
export {
  PET_ENDPOINTS_FILE,
  PET_ENDPOINT_TOKEN_BYTES,
  PET_ENDPOINT_TOKEN_MIN_LENGTH,
  createDefaultPetEndpoints,
  isValidPetEndpointToken,
  sanitizePetEndpointsState,
} from './pet/endpoints';
export type {
  PetEndpointToken,
  PetEndpointsState,
  PetObsEndpoint,
} from './pet/endpoints';

/** 桌宠共享类型与 IPC 上限（v5.6 抽到 pet/types.ts，避免 bridge 反向导入 barrel） */
export type {
  PetCompanionSettings,
  PetHitPolygon,
  PetHitProxy,
  PetPerformanceEvent,
  PetVoiceState,
  PetSpatialContext,
  PetSpatialContextResult,
  AppWindowRole,
} from './pet/types';
export { PET_HIT_PROXY_MAX_POINTS, PET_HIT_PROXY_MAX_POLYGONS, PET_SPATIAL_CONTEXT_CHANNEL, petSpatialContextSchema } from './pet/types';
/** v7.7 Task 5：main→pet 外部注意力目标只读事件通道 */
export {
  PET_ATTENTION_MAX_ABS_COORD,
  PET_ATTENTION_MAX_RECT_SIZE,
  PET_ATTENTION_MAX_TTL_MS,
  PET_ATTENTION_TARGET_CHANNEL,
  PET_ATTENTION_TARGET_QUERY_CHANNEL,
  PET_EXTERNAL_ATTENTION_SOURCES,
  isStaleAttentionTarget,
  petAttentionEnvelopeSchema,
  sanitizeExternalAttentionTarget,
} from './pet/attention-target';
export type { PetAttentionEnvelope } from './pet/attention-target';
/** v7.9 Task 5：main→pet approach 会话状态事件与只读查询通道 */
export {
  PET_APPROACH_CONTROL_CHANNEL, PET_APPROACH_EVENT_CHANNEL, PET_APPROACH_ORIGINS,
  PET_APPROACH_QUERY_CHANNEL, parsePetApproachControlRequest, parsePetApproachEvent,
} from './pet/approach/contract';
export type {
  PetApproachControlAction, PetApproachControlRequest, PetApproachDisplay, PetApproachEvent,
  PetApproachOrigin,
} from './pet/approach/contract';
export { isValidApproachExternalSessionKey, parsePetApproachExternalSignal, PET_APPROACH_EXTERNAL_INVALIDATION_REASONS, PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL } from './pet/approach/external-signal';
export type { PetApproachExternalInvalidationReason, PetApproachExternalSignal } from './pet/approach/external-signal';
/** v7.9 Task 6：多义候选严格校验与类型（只读展示建议） */
export { APPROACH_MAX_CANDIDATES, parseApproachCandidates, validateApproachCandidates } from './pet/approach/candidates';
export type { ApproachCandidateContext, ApproachCandidateDisplay, PetApproachCandidate } from './pet/approach/candidates';
/** v7.8 Task 5：main→pet 漫游移动只读事件与幂等归约 */
export {
  PET_ROAMING_MOTION_CHANNEL,
  PET_ROAMING_MOTION_MAX_SPEED_DIP,
  PET_ROAMING_MOTION_STALE_MS,
  PET_ROAMING_MOTION_TURN_HOLD_MS,
  PetRoamingMotionTracker,
  createIdleRoamingMotionState,
  parsePetRoamingMotionEvent,
} from './pet/roaming/roaming-motion';
export type {
  PetRoamingMotionBounds,
  PetRoamingMotionEvent,
  PetRoamingMotionKind,
  PetRoamingMotionState,
} from './pet/roaming/roaming-motion';
/** v7.8 Task 6：漫游配置与暂停矩阵（默认关闭；宽限恢复） */
export {
  DEFAULT_PET_ROAMING_CONFIG,
  PET_ROAMING_PAUSE_POLICIES,
  PET_ROAMING_RESUME_GRACE_MS,
  PET_ROAMING_SCOPES,
  createPetRoamingResumeGateState,
  evaluatePetRoamingPause,
  remainingPetRoamingGraceMs,
  sanitizePetRoamingConfig,
  stepPetRoamingResumeGate,
} from './pet/roaming/roaming-policy';
export type {
  PetRoamingConfig,
  PetRoamingPauseDecision,
  PetRoamingPausePolicy,
  PetRoamingPauseReason,
  PetRoamingResumeGateState,
  PetRoamingResumeGateStep,
  PetRoamingScope,
  PetRoamingSignalSnapshot,
} from './pet/roaming/roaming-policy';
export * from './pet/anchor'; // v7.11 Task 3：窗口锚点/转场状态只读事件与幂等归约

export type { PetCloseReason, PetOpenChange } from './pet/close-reason';
/**
 * preload 通过 contextBridge 暴露的桌宠桥（window.wbfm.pet）。
 * 主窗调用 open/close/isOpen/relayPerformance/onOpenChange；
 * 桌宠窗调用 reportHover/focusMain/onPerformance。
 * 不开放任何文件系统/壳能力。
 */
export type { PetContentRect, WbfmPetBridge } from './pet/bridge';

/** v7.35 M2：事件/命中轮廓净化纯函数拆到 pet/sanitize/，此处再导出保持公开面不变 */
export {
  PET_SUBTITLE_MAX,
  isPointInPetHitProxy,
  pointInPolygon,
  sanitizePetEvent,
  sanitizePetHitProxy,
} from './pet/sanitize/event-sanitize';
