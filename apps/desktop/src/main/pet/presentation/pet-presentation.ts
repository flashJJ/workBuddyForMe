/**
 * ARC-07 阶段 3：从 pet-manager.ts 抽出的表现层门面。
 *
 * 负责 pet:* IPC 映射与身份校验、右键菜单、状态/气泡/快捷动作/表现事件转发、
 * 在场参数转发与桌宠发送方判定；窗口、漫游、approach/注意力、指令与运行时经 host 注入。
 */
import {
  PET_QUICK_ACTIONS,
  sanitizePetEvent,
  type PetChatPromptKey,
  type PetPerformanceEvent,
  type PetQuickAction,
} from '@wbfm/shared/pet';
import type { PetPerformanceReceipt, PetStatusResponse } from '@wbfm/shared/schemas';
import { PERFORMANCE_CHANNEL, QUICK_ACTION_CHANNEL } from '../pet-constants';
import { PetCompanionSettingsStore, showDefaultPetContextMenu } from '../pet-menu';
import { registerPetIpc, type IpcMainLike } from '../pet-ipc';
import { requestPetChat } from '../chat';
import type { PetManagerDeps, PetWindowLike } from '../pet-types';
import type { PetRuntime } from '../presence';
import type { PetWindowLifecycle } from '../lifecycle/pet-window-lifecycle';
import type { PetRoamingFacade } from '../roaming/pet-roaming-facade';
import type { PetApproachFacade } from '../approach/pet-approach-facade';
import type { PetDirectiveFacade } from '../directive/pet-directive-facade';

/** PetManager 注入给表现层的宿主（各子系统门面 + 依赖）。 */
export interface PetPresentationHost {
  deps: PetManagerDeps;
  lifecycle: PetWindowLifecycle;
  roaming: PetRoamingFacade;
  approach: PetApproachFacade;
  directives: PetDirectiveFacade;
  runtime: PetRuntime;
  /** IPC 指令经 manager 公共方法转发（保持既有调用契约与测试可观测性）。 */
  performDirective(raw: unknown): Promise<PetPerformanceReceipt>;
  cancelDirective(requestId?: string): boolean;
}

/** 桌宠表现层门面（阶段 3 外提；公共方法与 PetManager 原方法同名同义）。 */
export class PetPresentation {
  /** 右键菜单勾选态：由桌宠窗上报 */
  private readonly companion = new PetCompanionSettingsStore();
  /** v6.4 M1：私聊独立窗打开器（由 index.ts 注入；缺省保持 v6.3 主窗路径） */
  private chatWindowOpener: ((key: PetChatPromptKey) => Promise<boolean>) | null = null;
  /** v6.4 M2：语音出口判定（中继/表演指令只接受 owner） */
  private voiceOwnerGuard: ((sender: unknown) => boolean) | null = null;

  constructor(private readonly host: PetPresentationHost) {}

  /** v6.4 M1：注入私聊窗打开器；未注入时「聊两句」仍走主窗预填草稿 */
  setChatWindowOpener(opener: (key: PetChatPromptKey) => Promise<boolean>): void {
    this.chatWindowOpener = opener;
  }

  /** v6.4 M2：注入语音出口判定；未注入时中继/指令仍只接受主窗 */
  setVoiceOwnerGuard(guard: (sender: unknown) => boolean): void {
    this.voiceOwnerGuard = guard;
  }

  /** v5.6：在场/隐私/首次互动/舒适参数统一交给 PetRuntime（净化在其内部完成） */
  reportPresenceConfig(raw: unknown): void { this.host.runtime.reportPresenceConfig(raw); }
  reportPrivacy(raw: unknown): void {
    this.host.runtime.reportPrivacy(raw);
    this.host.approach.checkPauseSignals();
  }
  reportFirstInteraction(raw: unknown): void { this.host.runtime.reportFirstInteraction(raw); }
  reportComfort(raw: unknown): void { this.host.runtime.reportComfort(raw); }
  isPresenceAvailable(): boolean { return this.host.runtime.isPresenceAvailable(); }
  isPresencePaused(): boolean { return this.host.runtime.isPresencePaused(); }
  togglePresencePause(): boolean { return this.host.runtime.togglePresencePause(); }

  /** v5.7 Pet MCP：显示一句气泡台词（不触发 TTS，限长由 sanitizePetEvent 兜底） */
  showSubtitle(text: string): void {
    const win = this.host.lifecycle.window;
    if (!win || win.isDestroyed()) return;
    const event = sanitizePetEvent({ kind: 'subtitle', text });
    if (event) win.webContents.send(PERFORMANCE_CHANNEL, event);
  }

  /** v5.7 Pet MCP：播放白名单快捷动作 */
  sendQuickAction(action: PetQuickAction): void {
    const win = this.host.lifecycle.window;
    if (!win || win.isDestroyed()) return;
    if (!(PET_QUICK_ACTIONS as readonly string[]).includes(action)) return;
    win.webContents.send(QUICK_ACTION_CHANNEL, action);
  }

  /** v5.7 Pet MCP：只读状态（不含 token/隐私细节） */
  getStatus(): PetStatusResponse {
    const { lifecycle, runtime, directives } = this.host;
    return {
      open: lifecycle.isOpen(),
      modelId: lifecycle.modelId,
      presenceEnabled: runtime.isPresenceAvailable(),
      presencePaused: runtime.isPresencePaused(),
      rig: directives.getRig(),
    };
  }

  /** 主窗中继的语音表现事件：净化后单窗转发；桌宠未开直接丢弃 */
  relayPerformance(raw: unknown): void {
    const win = this.host.lifecycle.window;
    if (!win || win.isDestroyed()) return;
    const event = sanitizePetEvent(raw) as PetPerformanceEvent | null;
    if (event) win.webContents.send(PERFORMANCE_CHANNEL, event);
  }

  /** v7.12：交互网关征询通过后打开小剧场（主进程舞台窗与桌宠互斥由既有逻辑处理） */
  openTheaterFromPet(): void { this.host.deps.openStage?.({ theater: true }); }

  /** v6.4 M1：sender 是否为当前桌宠窗（私聊窗 IPC 校验用） */
  isSender(sender: unknown): boolean {
    const win = this.host.lifecycle.window;
    return Boolean(win && !win.isDestroyed() && sender === win.webContents);
  }

  /** 注册 pet:* IPC（身份校验：中继仅主窗、悬停/拖拽/菜单仅当前桌宠窗） */
  registerIpc(ipc: IpcMainLike): void {
    const { lifecycle, roaming, approach, directives, deps } = this.host;
    registerPetIpc(
      ipc,
      {
        isOpen: () => lifecycle.isOpen(),
        open: (modelId) => lifecycle.open(modelId),
        close: () => lifecycle.close(),
        reportHover: (h) => lifecycle.reportHover(h),
        reportHitProxy: (raw) => lifecycle.reportHitProxy(raw),
        reportContentRect: (raw) => lifecycle.reportContentRect(raw),
        focusMain: (path) => lifecycle.focusMain(path),
        beginDrag: () => roaming.beginDrag(),
        dragTo: () => roaming.dragTo(),
        endDrag: () => roaming.endDrag(),
        requestMenu: () => lifecycle.requestMenu(),
        reportCompanionSettings: (raw) => this.companion.update(raw),
        reportPresenceConfig: (raw) => this.reportPresenceConfig(raw),
        reportPrivacy: (raw) => this.reportPrivacy(raw),
        reportFirstInteraction: (raw) => this.reportFirstInteraction(raw),
        reportComfort: (raw) => this.reportComfort(raw),
        relayPerformance: (raw) => this.relayPerformance(raw),
        confirmModel: (modelId) => lifecycle.confirmModel(modelId),
        performDirective: (raw) => this.host.performDirective(raw),
        confirmDirective: (raw) => directives.confirm(raw),
        markDirectiveReady: () => directives.markReady(),
        reportRig: (rig, modelId) => directives.reportRig(rig, modelId),
        getRig: () => directives.getRig(),
        getSpatialContext: () => approach.getSpatialContext(),
        getAttentionTarget: () => approach.getExternalAttentionTarget(),
        getApproachEvent: () => approach.getApproachEvent(),
        controlApproach: (raw) => approach.controlApproach(raw),
        cancelDirective: (requestId) => this.host.cancelDirective(requestId),
        reportRoamingConfig: (raw) => roaming.reportRoamingConfig(raw),
        reportRoamingReady: (ready) => roaming.reportRoamingReady(ready),
        reportRoamingBlocked: (blocked) => roaming.reportRoamingBlocked(blocked),
        holdRoaming: (durationMs) => roaming.holdRoaming(durationMs),
        returnRoamHome: () => roaming.returnRoamHomeByUser(),
        requestRoamingNow: () => roaming.requestRoamingNow(),
        openTheater: () => this.openTheaterFromPet(),
      },
      {
        fromMain: (s) => s === deps.getMainWindow()?.webContents,
        fromPet: (s) => s === lifecycle.window?.webContents,
        fromVoiceOwner: (s) => this.voiceOwnerGuard?.(s) ?? s === deps.getMainWindow()?.webContents,
      },
    );
  }

  /** 渲染层右键菜单：弹前由 lifecycle 强制可交互；动作经宿主门面转发。 */
  showMenu(win: PetWindowLike): void {
    const { lifecycle, runtime, deps } = this.host;
    const show = deps.showContextMenu ?? showDefaultPetContextMenu;
    show(win, {
      isClickThrough: lifecycle.isClickThrough(),
      companion: this.companion.get(),
      presencePaused: runtime.isPresencePaused(),
      focusMain: (path) => lifecycle.focusMain(path),
      toggleClickThrough: () => lifecycle.toggleClickThrough(),
      togglePresencePause: () => runtime.togglePresencePause(),
      quickAction: (action: PetQuickAction) => win.webContents.send(QUICK_ACTION_CHANNEL, action),
      requestChat: (key) => {
        lifecycle.takeoverMotion('chat');
        if (this.chatWindowOpener) {
          void this.chatWindowOpener(key).catch(() => lifecycle.focusMain('/chat?pet=1'));
          return;
        }
        requestPetChat(key, () => lifecycle.focusMain('/chat?pet=1'), () => deps.getMainWindow());
      },
      hide: () => void lifecycle.close(),
    });
  }
}
