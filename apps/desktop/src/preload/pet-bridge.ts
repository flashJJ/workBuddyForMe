import { ipcRenderer } from 'electron';
import type {
  PetAttentionEnvelope,
  PetCloseReason,
  PetOpenChange,
  WbfmPetBridge,
} from '@wbfm/shared/pet';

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
const PET_CHAT_PROMPT_KEYS = ['greet', 'comfort', 'play'] as const;
const PET_CLOSE_REASONS = ['user', 'crash', 'quit', 'unknown'] as const;

function subscribe(channel: string, cb: (payload: unknown) => void): () => void {
  const handler = (_event: unknown, payload: unknown) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

function isPetChatPromptKey(value: unknown): value is (typeof PET_CHAT_PROMPT_KEYS)[number] {
  return typeof value === 'string' && (PET_CHAT_PROMPT_KEYS as readonly string[]).includes(value);
}

/** 兼容旧主进程的 boolean 广播；新格式带上关闭原因供前端区分用户隐藏与崩溃 */
export function toPetOpenChange(payload: unknown): PetOpenChange | null {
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
  onDirectiveCancel: (cb) => subscribe(PET_DIRECTIVE_CANCEL_CHANNEL, (payload) => cb(typeof payload === 'string' ? payload : undefined)),
  reportDirectiveReceipt: (receipt) => ipcRenderer.send(PET_DIRECTIVE_RECEIPT_CHANNEL, receipt),
};
