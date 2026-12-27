import { ipcRenderer } from 'electron';
import type {
  PetApproachEvent,
  PetApproachExternalSignal,
  PetAttentionEnvelope,
  PetCloseReason,
  PetOpenChange,
  PetRoamingMotionEvent,
  PetWindowAnchorStateEvent,
  WbfmPetBridge,
} from '@wbfm/shared/pet';
import { parseWindowAnchorStatePayload } from './window-anchor-state-parse';

const PET_ROAMING_MOTION_CHANNEL = 'pet:roaming-motion';
const PET_WINDOW_ANCHOR_STATE_CHANNEL = 'pet:window-anchor-state';
const PET_ROAMING_CONFIG_CHANNEL = 'pet:roaming-config';
const PET_ROAMING_READY_CHANNEL = 'pet:roaming-ready';
const PET_ROAMING_BLOCKED_CHANNEL = 'pet:roaming-blocked';
const PET_ROAMING_HOME_CHANNEL = 'pet:roaming-return-home';
const PET_ROAMING_REQUEST_START_CHANNEL = 'pet:roaming-request-start';
const PET_ROAMING_HOLD_CHANNEL = 'pet:roaming-hold';
const PET_OPEN_THEATER_CHANNEL = 'pet:open-theater';
const PET_CHAT_REQUEST_CHANNEL = 'pet:chat-request';
const PET_DIRECTIVE_CHANNEL = 'pet:directive';
const PET_DIRECTIVE_REQUEST_CHANNEL = 'pet:directive-request';
const PET_DIRECTIVE_RECEIPT_CHANNEL = 'pet:directive-receipt';
const PET_DIRECTIVE_CANCEL_CHANNEL = 'pet:directive-cancel';
const PET_DIRECTIVE_READY_CHANNEL = 'pet:directive-ready';
const PET_RIG_REPORT_CHANNEL = 'pet:rig-report';
const PET_RIG_QUERY_CHANNEL = 'pet:get-rig';
const PET_SPATIAL_CONTEXT_CHANNEL = 'pet:get-spatial-context';
const PET_ATTENTION_TARGET_CHANNEL = 'pet:attention-target';
const PET_ATTENTION_TARGET_QUERY_CHANNEL = 'pet:get-attention-target';
const PET_APPROACH_EVENT_CHANNEL = 'pet:approach-event';
const PET_APPROACH_QUERY_CHANNEL = 'pet:get-approach';
const PET_APPROACH_CONTROL_CHANNEL = 'pet:approach-control';
const PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL = 'pet:approach-external-signal';
const PET_CHAT_PROMPT_KEYS = ['greet', 'comfort', 'play'] as const;
const PET_CLOSE_REASONS = ['user', 'crash', 'quit', 'unknown'] as const;
const APPROACH_EXTERNAL_REASONS = ['occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere'] as const;

function subscribe(channel: string, cb: (payload: unknown) => void): () => void {
  const handler = (_event: unknown, payload: unknown) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

function isPetChatPromptKey(value: unknown): value is (typeof PET_CHAT_PROMPT_KEYS)[number] {
  return typeof value === 'string' && (PET_CHAT_PROMPT_KEYS as readonly string[]).includes(value);
}

/** preload 不引 shared 运行时（避免 bundle 拉入 zod）：内联与 shared 同口径的漫游事件校验。 */
function parseRoamingMotionPayload(raw: unknown): PetRoamingMotionEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!['idle', 'start', 'walk', 'turn', 'stop'].includes(r.kind as string)) return null;
  if (r.movementId !== null && r.movementId !== undefined &&
      (typeof r.movementId !== 'string' || !r.movementId.trim())) return null;
  if (!Number.isInteger(r.windowGeneration) || (r.windowGeneration as number) < 0) return null;
  if (r.direction !== -1 && r.direction !== 0 && r.direction !== 1) return null;
  if (!finite(r.actualSpeedDip) || r.actualSpeedDip < 0 || r.actualSpeedDip > 400) return null;
  if (!finite(r.targetSpeedDip) || r.targetSpeedDip < 0 || r.targetSpeedDip > 400) return null;
  if (!finite(r.timestamp) || r.timestamp < 0) return null;
  if (r.paused !== undefined && typeof r.paused !== 'boolean') return null;
  const b = r.bounds as Record<string, unknown> | null | undefined;
  if (b !== undefined && b !== null) {
    if (typeof b !== 'object' || ![b.x, b.y, b.width, b.height].every(finite) ||
        (b.width as number) <= 0 || (b.height as number) <= 0) return null;
  }
  return {
    kind: r.kind as PetRoamingMotionEvent['kind'],
    movementId: typeof r.movementId === 'string' ? r.movementId : null,
    windowGeneration: r.windowGeneration as number,
    direction: r.direction as -1 | 0 | 1,
    actualSpeedDip: r.actualSpeedDip, targetSpeedDip: r.targetSpeedDip,
    timestamp: r.timestamp,
    ...(r.paused === true ? { paused: true } : {}),
    bounds: b ? { x: b.x as number, y: b.y as number, width: b.width as number, height: b.height as number } : null,
  };
}

/** preload 内联严格校验外部失效信号：仅白名单字段，非法载荷整条丢弃（不引 shared 运行时）。 */
function parseApproachExternalSignalPayload(raw: unknown): PetApproachExternalSignal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((key) => key !== 'type' && key !== 'sessionKey' && key !== 'reason')) return null;
  if (r.type !== 'invalidation') return null;
  if (typeof r.sessionKey !== 'string' || r.sessionKey.length === 0 || r.sessionKey.length > 200 ||
      r.sessionKey.trim() !== r.sessionKey) return null;
  if (typeof r.reason !== 'string' ||
      !(APPROACH_EXTERNAL_REASONS as readonly string[]).includes(r.reason)) return null;
  return { type: 'invalidation', sessionKey: r.sessionKey, reason: r.reason as PetApproachExternalSignal['reason'] };
}

/** 兼容旧主进程的 boolean 广播；新格式带上关闭原因供前端区分用户隐藏与崩溃 */
function toPetOpenChange(payload: unknown): PetOpenChange | null {
  if (typeof payload === 'boolean') return { open: payload, reason: payload ? null : 'unknown' };
  if (payload && typeof payload === 'object' && 'open' in payload) {
    const value = payload as { open?: unknown; reason?: unknown };
    return {
      open: Boolean(value.open),
      reason: typeof value.reason === 'string' &&
        (PET_CLOSE_REASONS as readonly string[]).includes(value.reason)
        ? value.reason as PetCloseReason
        : null,
    };
  }
  return null;
}

/** 桌宠桥：通道白名单与主进程身份校验共同限制权限，不暴露 Node 能力。 */
export const petBridge: WbfmPetBridge = {
  open: (modelId) => ipcRenderer.invoke('pet:open', modelId),
  close: () => ipcRenderer.invoke('pet:close'),
  isOpen: () => ipcRenderer.invoke('pet:is-open') as Promise<boolean>,
  reportHover: (hovering) => ipcRenderer.send('pet:hover', hovering),
  reportHitProxy: (proxy) => ipcRenderer.send('pet:hit-proxy', proxy),
  reportContentRect: (rect) => ipcRenderer.send('pet:content-rect', rect),
  focusMain: (path) => ipcRenderer.send('pet:focus-main', path),
  dragBegin: () => ipcRenderer.send('pet:drag-begin'),
  dragTo: () => ipcRenderer.send('pet:drag-to'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  showMenu: () => ipcRenderer.send('pet:show-menu'),
  reportCompanionSettings: (settings) => ipcRenderer.send('pet:companion-settings', settings),
  onPresence: (cb) => subscribe('pet:presence', (payload) => cb(payload as Parameters<typeof cb>[0])),
  reportPresenceConfig: (settings) => ipcRenderer.send('pet:presence-config', settings),
  reportPrivacy: (mode) => ipcRenderer.send('pet:privacy', mode),
  reportFirstInteraction: (kind) => ipcRenderer.send('pet:first-interaction', { at: Date.now(), kind }),
  onFirstInteraction: (cb) => subscribe('pet:first-interaction', (payload) => cb(payload as Parameters<typeof cb>[0])),
  reportComfort: (settings) => ipcRenderer.send('pet:comfort', settings),
  relayPerformance: (event) => ipcRenderer.send('pet:relay', event),
  onModelChange: (cb) => subscribe('pet:model-changed', (payload) => cb(String(payload))),
  confirmModel: (modelId) => ipcRenderer.send('pet:model-applied', modelId),
  onQuickAction: (cb) => subscribe('pet:quick-action', (payload) => cb(payload as Parameters<typeof cb>[0])),
  onPerformance: (cb) => subscribe('pet:performance', (payload) => cb(payload as Parameters<typeof cb>[0])),
  onOpenChange: (cb) => subscribe('pet:open-changed', (payload) => {
    const change = toPetOpenChange(payload);
    if (change) cb(change);
  }),
  onChatRequest: (cb) => subscribe(PET_CHAT_REQUEST_CHANNEL, (payload) => {
    if (isPetChatPromptKey(payload)) cb(payload);
  }),
  perform: (request) => ipcRenderer.invoke(PET_DIRECTIVE_CHANNEL, request),
  cancelDirective: (requestId?: string) => ipcRenderer.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, requestId) as Promise<boolean>,
  onDirective: (cb) => subscribe(PET_DIRECTIVE_REQUEST_CHANNEL, (payload) => cb(payload as Parameters<typeof cb>[0])),
  reportDirectiveReady: () => ipcRenderer.send(PET_DIRECTIVE_READY_CHANNEL),
  reportRig: (rig, modelId) => ipcRenderer.send(PET_RIG_REPORT_CHANNEL, rig, modelId),
  getRig: () => ipcRenderer.invoke(PET_RIG_QUERY_CHANNEL) as Promise<'vrm0' | 'vrm1' | 'live2d' | null>,
  getSpatialContext: () => ipcRenderer.invoke(PET_SPATIAL_CONTEXT_CHANNEL),
  onAttentionTarget: (cb) => subscribe(PET_ATTENTION_TARGET_CHANNEL, (payload) => cb(payload as PetAttentionEnvelope)),
  getAttentionTarget: () => ipcRenderer.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL) as Promise<PetAttentionEnvelope | null>,
  onApproachEvent: (cb) => subscribe(PET_APPROACH_EVENT_CHANNEL, (payload) => cb(payload as PetApproachEvent)),
  onApproachExternalSignal: (cb) => subscribe(PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL, (payload) => {
    const signal = parseApproachExternalSignalPayload(payload);
    if (signal) cb(signal);
  }),
  getApproachEvent: () => ipcRenderer.invoke(PET_APPROACH_QUERY_CHANNEL) as Promise<PetApproachEvent | null>,
  controlApproach: (request) => ipcRenderer.invoke(PET_APPROACH_CONTROL_CHANNEL, request) as Promise<boolean>,
  onRoamingMotion: (cb) => subscribe(PET_ROAMING_MOTION_CHANNEL, (payload) => {
    const event = parseRoamingMotionPayload(payload);
    if (event) cb(event);
  }),
  onWindowAnchorState: (cb) => subscribe(PET_WINDOW_ANCHOR_STATE_CHANNEL, (payload) => {
    const event = parseWindowAnchorStatePayload(payload);
    if (event) cb(event as PetWindowAnchorStateEvent);
  }),
  reportRoamingConfig: (settings) => ipcRenderer.send(PET_ROAMING_CONFIG_CHANNEL, settings),
  reportRoamingReady: (ready) => ipcRenderer.send(PET_ROAMING_READY_CHANNEL, ready === true),
  reportRoamingBlocked: (blocked) => ipcRenderer.send(PET_ROAMING_BLOCKED_CHANNEL, blocked === true),
  returnRoamingHome: () => ipcRenderer.invoke(PET_ROAMING_HOME_CHANNEL) as Promise<boolean>,
  requestRoamingNow: () => ipcRenderer.invoke(PET_ROAMING_REQUEST_START_CHANNEL) as Promise<boolean>,
  holdRoaming: (durationMs) => ipcRenderer.send(PET_ROAMING_HOLD_CHANNEL, durationMs),
  openTheater: () => ipcRenderer.send(PET_OPEN_THEATER_CHANNEL),
  onDirectiveCancel: (cb) => subscribe(PET_DIRECTIVE_CANCEL_CHANNEL, (payload) => cb(typeof payload === 'string' ? payload : undefined)),
  reportDirectiveReceipt: (receipt) => ipcRenderer.send(PET_DIRECTIVE_RECEIPT_CHANNEL, receipt),
};
