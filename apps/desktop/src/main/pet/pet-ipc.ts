/**
 * pet:* IPC 注册（v1.1 M2 从 pet-manager 抽出，channel→动作映射零改动）。
 *
 * 纯注册表：channel 名与参数形状集中在此；发送方身份校验（中继仅主窗、
 * 悬停/拖拽/菜单仅桌宠）仍由 manager 的 fromMain/当前 webContents 承担，
 * 本模块不持有窗口引用。
 */

import {
  PET_APPROACH_CONTROL_CHANNEL,
  PET_APPROACH_QUERY_CHANNEL,
  PET_ATTENTION_TARGET_QUERY_CHANNEL,
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_CHANNEL,
  PET_DIRECTIVE_READY_CHANNEL,
  PET_DIRECTIVE_RECEIPT_CHANNEL,
  PET_RIG_QUERY_CHANNEL,
  PET_RIG_REPORT_CHANNEL,
  PET_SPATIAL_CONTEXT_CHANNEL,
} from '@wbfm/shared/pet';
import type { PetPerformanceReceipt } from '@wbfm/shared/schemas';
import { normalizeDirectiveRequestId } from './directive/request-id';

export interface IpcEventLike {
  sender: unknown;
}

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: IpcEventLike, ...args: unknown[]) => unknown,
  ): void;
  on(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => void): void;
}

/** manager 暴露给 IPC 的动作面（身份校验在各 guard 内） */
export interface PetIpcActions {
  isOpen(): boolean;
  open(modelId?: string): Promise<boolean> | boolean;
  close(): Promise<unknown> | unknown;
  reportHover(hovering: boolean): void;
  /** v3.0 P0：渲染层上报的命中轮廓（未净化，由 manager 走 shared 净化） */
  reportHitProxy(raw: unknown): void;
  /** 真机修复：渲染层上报可见 VRM 内容框（归一化；未净化，由 manager 校验） */
  reportContentRect(raw: unknown): void;
  focusMain(path?: string): void;
  beginDrag(): void;
  dragTo(): void;
  endDrag(): void;
  requestMenu(): void;
  /** v3.0：渲染层上报静音/主动说话状态（未净化，由 manager 收口） */
  reportCompanionSettings(raw: unknown): void;
  /** v5.6：渲染层上报 presence 开关/灵敏度（未净化，由 manager 收口） */
  reportPresenceConfig(raw: unknown): void;
  /** v5.6：渲染层上报手动隐私模式（未净化，由 manager 收口） */
  reportPrivacy(raw: unknown): void;
  /** v5.6：首次摸头/首次聊天（未净化，由 manager 收口） */
  reportFirstInteraction(raw: unknown): void;
  /** v5.6：缩放/透明度/安静模式（未净化，由 manager 收口） */
  reportComfort(raw: unknown): void;
  relayPerformance(raw: unknown): void;
  /** v3.0 P4：渲染层确认换模型已应用（等待回执的 swapModel 据此走原位路径） */
  confirmModel(modelId: string): void;
  /** v6.3 M1：主窗发送表演指令（请求-响应） */
  performDirective(raw: unknown): Promise<PetPerformanceReceipt>;
  /** v6.3 M1：桌宠窗上报指令回执 */
  confirmDirective(raw: unknown): void;
  /** 当前桌宠窗完成指令订阅，释放主进程早期等待请求。 */
  markDirectiveReady(): void;
  reportRig(rig: 'vrm0' | 'vrm1' | 'live2d' | null, modelId?: string): void;
  getRig(): 'vrm0' | 'vrm1' | 'live2d' | null;
  getSpatialContext?(): import('@wbfm/shared/pet').PetSpatialContext | null;
  /** v7.7：当前外部注意力目标（仅当前 pet sender 可读） */
  getAttentionTarget?(): import('@wbfm/shared/pet').PetAttentionEnvelope | null;
  /** v7.9 Task 5：当前 approach 会话快照（仅当前 pet sender 可读） */
  getApproachEvent?(): import('@wbfm/shared/pet').PetApproachEvent | null;
  /** v7.9 Task 5：渲染层取消/暂停/确认主进程 approach 会话（仅当前 pet sender） */
  controlApproach?(raw: unknown): boolean;
  /** v6.3 M3b：主窗请求停止表演；requestId 缺省停止全部活动 */
  cancelDirective(requestId?: string): boolean;
  /** v7.8 Task 6：桌宠窗上报漫游配置（默认关闭；未净化，由 manager 收口） */
  reportRoamingConfig(raw: unknown): void;
  /** 桌宠窗渲染层/模型加载完成状态（加载完成前不得启动漫步） */
  reportRoamingReady?(ready: boolean): void;
  /** 桌宠窗上报步态因行为/脚本/坐姿等让位（布尔；未实现时忽略） */
  reportRoamingBlocked?(blocked: boolean): void;
  /** v7.13：点击/征询期间暂缓窗移（毫秒；0 提前解除） */
  holdRoaming?(durationMs: number): void;
  /** v7.8 Task 6：主窗设置“停止并回到默认位置” */
  returnRoamHome(): boolean;
  /** v7.12：桌宠主动提议“现在去散步”（仅已开启漫步时生效） */
  requestRoamingNow?(): boolean;
  /** v7.12：桌宠主动提议“去小剧场” */
  openTheater?(): void;
}

interface PetIpcGuards {
  /** 发送方是否为主窗 webContents */
  fromMain(sender: unknown): boolean;
  /** 发送方是否为当前桌宠窗 webContents */
  fromPet(sender: unknown): boolean;
  /**
   * v6.4 M2：发送方是否为当前语音出口窗口（主窗或私聊窗）。
   * 未注入时回落「仅主窗」，保持旧行为。
   */
  fromVoiceOwner?(sender: unknown): boolean;
}

/** 注册全部 pet:* IPC；返回 void（与原 manager.registerIpc 一致） */
export function registerPetIpc(
  ipc: IpcMainLike,
  actions: PetIpcActions,
  guards: PetIpcGuards,
): void {
  ipc.handle('pet:open', (event, modelId) => {
    if (!guards.fromMain(event.sender)) return actions.isOpen();
    return actions.open(typeof modelId === 'string' ? modelId : undefined);
  });
  ipc.handle('pet:close', (event) => {
    if (!guards.fromMain(event.sender)) return undefined;
    return actions.close();
  });
  ipc.handle('pet:is-open', () => actions.isOpen());
  ipc.on('pet:hover', (event, hovering) => {
    if (guards.fromPet(event.sender)) actions.reportHover(Boolean(hovering));
  });
  ipc.on('pet:hit-proxy', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportHitProxy(raw);
  });
  ipc.on('pet:content-rect', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportContentRect(raw);
  });
  ipc.on('pet:focus-main', (event, path) => {
    if (guards.fromPet(event.sender)) {
      actions.focusMain(typeof path === 'string' ? path : undefined);
    }
  });
  // 手动拖拽（替代被 app-region 吞事件的系统拖拽）：仅桌宠窗可驱动
  ipc.on('pet:drag-begin', (event) => {
    if (guards.fromPet(event.sender)) actions.beginDrag();
  });
  ipc.on('pet:drag-to', (event) => {
    if (guards.fromPet(event.sender)) actions.dragTo();
  });
  ipc.on('pet:drag-end', (event) => {
    if (guards.fromPet(event.sender)) actions.endDrag();
  });
  // 右键菜单：渲染层显式上报（app-region drag 会吞 contextmenu）
  ipc.on('pet:show-menu', (event) => {
    if (guards.fromPet(event.sender)) actions.requestMenu();
  });
  ipc.on('pet:companion-settings', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportCompanionSettings(raw);
  });
  ipc.on('pet:presence-config', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportPresenceConfig(raw);
  });
  ipc.on('pet:privacy', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportPrivacy(raw);
  });
  ipc.on('pet:first-interaction', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportFirstInteraction(raw);
  });
  ipc.on('pet:comfort', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportComfort(raw);
  });
  ipc.on('pet:relay', (event, raw) => {
    if (isVoiceOwner(event.sender, guards)) actions.relayPerformance(raw);
  });
  // v3.0 P4：换模型回执（仅当前桌宠窗；参数必须是字符串）
  ipc.on('pet:model-applied', (event, modelId) => {
    if (guards.fromPet(event.sender) && typeof modelId === 'string') {
      actions.confirmModel(modelId);
    }
  });
  // v6.3 M1：表演指令（主窗或当前语音出口窗口可发；桌宠窗只回执）
  ipc.handle(PET_DIRECTIVE_CHANNEL, (event, raw) =>
    guards.fromMain(event.sender) || isVoiceOwner(event.sender, guards)
      ? actions.performDirective(raw)
      : deniedDirectiveReceipt(raw),
  );
  ipc.handle(PET_DIRECTIVE_CANCEL_CHANNEL, (event, requestId?: unknown) => {
    if (!guards.fromMain(event.sender)) return false;
    // 只有缺省表示全部；null/数字等非法值不得被旧兼容写法变成广播。
    if (requestId !== undefined && typeof requestId !== 'string') return false;
    return actions.cancelDirective(requestId);
  });
  ipc.handle(PET_RIG_QUERY_CHANNEL, (event) =>
    guards.fromMain(event.sender) || isVoiceOwner(event.sender, guards) ? actions.getRig() : null);
  ipc.handle(PET_SPATIAL_CONTEXT_CHANNEL, (event) =>
    guards.fromPet(event.sender) ? actions.getSpatialContext?.() ?? null : null);
  ipc.handle(PET_ATTENTION_TARGET_QUERY_CHANNEL, (event) =>
    guards.fromPet(event.sender) ? actions.getAttentionTarget?.() ?? null : null);
  ipc.handle(PET_APPROACH_QUERY_CHANNEL, (event) =>
    guards.fromPet(event.sender) ? actions.getApproachEvent?.() ?? null : null);
  ipc.handle(PET_APPROACH_CONTROL_CHANNEL, (event, raw) =>
    guards.fromPet(event.sender) ? actions.controlApproach?.(raw) ?? false : false);
  ipc.on(PET_RIG_REPORT_CHANNEL, (event, rig, modelId) => {
    if (!guards.fromPet(event.sender)) return;
    const valid = rig === null || rig === 'vrm0' || rig === 'vrm1' || rig === 'live2d';
    if (!valid || (modelId !== undefined && typeof modelId !== 'string')) return;
    if (typeof modelId === 'string') actions.reportRig(rig, modelId);
    else actions.reportRig(rig);
  });
  ipc.on(PET_DIRECTIVE_READY_CHANNEL, (event) => {
    if (guards.fromPet(event.sender)) actions.markDirectiveReady();
  });
  ipc.on(PET_DIRECTIVE_RECEIPT_CHANNEL, (event, raw) => {
    if (guards.fromPet(event.sender)) actions.confirmDirective(raw);
  });
  // v7.8 Task 6：漫游配置由桌宠窗按 voice settings 上报；停止归位由主窗设置页触发
  ipc.on('pet:roaming-config', (event, raw) => {
    if (guards.fromPet(event.sender)) actions.reportRoamingConfig(raw);
  });
  ipc.on('pet:roaming-ready', (event, raw) => {
    if (guards.fromPet(event.sender) && typeof raw === 'boolean') actions.reportRoamingReady?.(raw);
  });
  ipc.on('pet:roaming-blocked', (event, raw) => {
    if (guards.fromPet(event.sender) && typeof raw === 'boolean') actions.reportRoamingBlocked?.(raw);
  });
  ipc.on('pet:roaming-hold', (event, raw) => {
    if (guards.fromPet(event.sender) && typeof raw === 'number' && Number.isFinite(raw)) actions.holdRoaming?.(raw);
  });
  ipc.handle('pet:roaming-return-home', (event) =>
    guards.fromMain(event.sender) ? actions.returnRoamHome() : false);
  ipc.handle('pet:roaming-request-start', (event) =>
    guards.fromPet(event.sender) ? actions.requestRoamingNow?.() ?? false : false);
  ipc.on('pet:open-theater', (event) => {
    if (guards.fromPet(event.sender)) actions.openTheater?.();
  });
}

/** v6.4 M2：中继/表演指令的发送方必须是当前语音出口（未注入回落主窗） */
function isVoiceOwner(sender: unknown, guards: PetIpcGuards): boolean {
  return guards.fromVoiceOwner ? guards.fromVoiceOwner(sender) : guards.fromMain(sender);
}

/** 非主窗调用：返回可读拒绝回执（不把异常抛给渲染层） */
function deniedDirectiveReceipt(raw: unknown): PetPerformanceReceipt {
  const rawId =
    typeof raw === 'object' && raw !== null ? (raw as { requestId?: unknown }).requestId : undefined;
  const requestId = normalizeDirectiveRequestId(rawId);
  const at = Date.now();
  return {
    requestId,
    status: 'rejected',
    ok: false,
    startedAt: at,
    finishedAt: at,
    reason: 'channel_offline',
    detail: '调用方无权发送表演指令',
  };
}
