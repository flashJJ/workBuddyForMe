/**
 * 桌宠 preload 桥契约（v1.0 起；v5.6 增 presence/privacy/first-interaction/comfort）。
 * 只含类型，无运行时依赖；preload 侧按通道名内联实现。
 */
import type { PetOpenChange } from './close-reason';
import type { PetChatPromptKey, PetQuickAction } from '../schemas/pet';
import type { PetPerformanceReceipt, PetPerformanceRequest } from '../schemas/pet/performance';
import type { PetCompanionSettings, PetHitProxy, PetPerformanceEvent } from './types';
import type { PetSpatialContextResult } from './types';
import type {
  PetComfortSettings,
  PetFirstInteraction,
  PetFirstInteractionKind,
  PetPresenceEvent,
  PetPresenceSettings,
  PetPrivacyMode,
} from './presence';
import type { PetAttentionEnvelope } from './attention-target';
import type { PetApproachControlRequest, PetApproachEvent } from './approach/contract';
import type { PetApproachExternalSignal } from './approach/external-signal';
import type { PetRoamingMotionEvent } from './roaming/roaming-motion';
import type { PetRoamingConfig } from './roaming/roaming-policy';
import type { PetWindowAnchorStateEvent } from './anchor/window-anchor-state';

/** 可见内容框（归一化 0..1，相对窗口视口左上）：漫游边缘回弹按 VRM 可见部分而不是透明大窗判定 */
export interface PetContentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WbfmPetBridge {
  /** 主窗：打开桌宠（幂等）；modelId 非法/缺省回落 haru；返回当前是否打开 */
  open(modelId?: string): Promise<boolean>;
  /** 主窗：关闭桌宠（幂等） */
  close(): Promise<void>;
  isOpen(): Promise<boolean>;
  /** 桌宠窗：命中盒悬停结果（穿透滞回输入；高频，主进程节流） */
  reportHover(hovering: boolean): void;
  /** 桌宠窗：上报模型命中轮廓（模型加载/尺寸变化时；null 回落固定矩形） */
  reportHitProxy(proxy: PetHitProxy | null): void;
  /** 桌宠窗：上报可见 VRM 内容框（归一化；主进程漫游边缘回弹/夹紧用；旧主进程可缺省） */
  reportContentRect?(rect: PetContentRect | null): void;
  /** 桌宠窗：双击回主窗（主窗显示并聚焦）；可选站内路径用于工作/审批深链 */
  focusMain(path?: string): void;
  /**
   * 桌宠窗：手动拖拽（替代 -webkit-app-region:drag，避免系统拖拽层吞右键/双击）。
   * 位置完全由主进程读全局 DIP 光标决定，渲染端不发坐标（避免缩放像素错位）。
   * dragTo 是移动心跳（按住期间 mousemove 触发即可，无需参数）。
   */
  dragBegin(): void;
  dragTo(): void;
  dragEnd(): void;
  /** 桌宠窗：右键角色 → 请求主进程弹出菜单（渲染层显式上报） */
  showMenu(): void;
  /** 桌宠窗：上报当前静音/主动说话状态，供右键菜单显示勾选态 */
  reportCompanionSettings(settings: PetCompanionSettings): void;
  /** v5.6：桌宠窗订阅主进程的在场状态（按状态变化发送，不逐样本刷屏） */
  onPresence(cb: (event: PetPresenceEvent) => void): () => void;
  /** v5.6：桌宠窗读取 settings 后上报 presence 开关/灵敏度（主进程不直读数据库） */
  reportPresenceConfig(settings: PetPresenceSettings): void;
  /** v5.6：桌宠窗上报手动隐私模式（off/manual/auto） */
  reportPrivacy(mode: PetPrivacyMode): void;
  /** v5.6：首次摸头/首次聊天，本地激活计数；不上传 */
  reportFirstInteraction(kind: PetFirstInteractionKind): void;
  /** v5.6：主窗订阅首次互动（仅用于 onboarding 文案/本地计数） */
  onFirstInteraction(cb: (event: PetFirstInteraction) => void): () => void;
  /** v5.6：桌宠窗上报连续缩放/不透明度/安静模式 */
  reportComfort(settings: PetComfortSettings): void;
  /** 主窗：中继语音表现事件（单窗转发；桌宠未开时主进程直接丢弃） */
  relayPerformance(event: PetPerformanceEvent): void;
  /**
   * 桌宠窗：订阅主进程的换模型通知（原位热替换，不重建窗口）。
   * 渲染层应用后必须 `confirmModel` 回执；主进程超时未收到回执会回退为重建窗口。
   */
  onModelChange(cb: (modelId: string) => void): () => void;
  /** 桌宠窗：换模型已应用回执（仅回执主进程最近一次通知的 modelId 有效） */
  confirmModel(modelId: string): void;
  /** 桌宠窗：订阅右键菜单快捷动作（静音 / 主动说话 / 场戏），返回取消订阅 */
  onQuickAction(cb: (action: PetQuickAction) => void): () => void;
  /** 桌宠窗：订阅表现事件，返回取消订阅 */
  onPerformance(cb: (event: PetPerformanceEvent) => void): () => void;
  /** 主窗：订阅桌宠开关状态（用于主窗形象栏让位/偏好落库），返回取消订阅 */
  onOpenChange(cb: (change: PetOpenChange) => void): () => void;
  /** 主窗：订阅桌宠「聊两句」语义键（只预填草稿，不自动发送），返回取消订阅 */
  onChatRequest(cb: (key: PetChatPromptKey) => void): () => void;
  /** v6.3 M1：主窗发送一条表演指令（请求-响应；失败也返回可读回执） */
  perform(request: PetPerformanceRequest): Promise<PetPerformanceReceipt>;
  /** v6.3 M1：桌宠窗订阅主进程转发的表演指令 */
  onDirective(cb: (request: PetPerformanceRequest) => void): () => void;
  /** 桌宠窗完成指令订阅后通知主进程；旧 preload 可缺省。 */
  reportDirectiveReady?(): void;
  /** 当前模型实际 rig；模型卸载/切换未知时上报 null。 */
  reportRig?(rig: 'vrm0' | 'vrm1' | 'live2d' | null, modelId?: string): void;
  /** 主窗读取当前 rig；旧主进程缺失时由调用方回落 unknown。 */
  getRig?(): Promise<'vrm0' | 'vrm1' | 'live2d' | null>;
  /** 桌宠窗：读取自身全局 DIP bounds 与显示代际；旧主进程缺省为 null。 */
  getSpatialContext?(): Promise<PetSpatialContextResult>;
  /** v7.7：桌宠窗订阅主进程外部注意力目标（只读事件；target=null 表示清除）。 */
  onAttentionTarget?(cb: (envelope: PetAttentionEnvelope) => void): () => void;
  /** v7.7：桌宠窗读取当前绑定的外部注意力目标（仅当前 pet sender；旧主进程缺省 null）。 */
  getAttentionTarget?(): Promise<PetAttentionEnvelope | null>;
  /** v7.8 Task 5：桌宠窗订阅主进程漫游移动状态（只读白名单转发；非法载荷忽略）。 */
  onRoamingMotion?(cb: (event: PetRoamingMotionEvent) => void): () => void;
  /** v7.11 Task 3：桌宠窗订阅主进程窗口锚点/转场状态（只读白名单转发；非法载荷忽略）。 */
  onWindowAnchorState?(cb: (event: PetWindowAnchorStateEvent) => void): () => void;
  /** v7.8 Task 6：桌宠窗读取 voice settings 后上报漫游开关/范围/暂停策略（默认关闭） */
  reportRoamingConfig?(settings: PetRoamingConfig): void;
  /** 桌宠窗模型/舞台加载完成（true）或卸载/重载中（false）：加载完成前主进程不得启动窗移/动作 */
  reportRoamingReady?(ready: boolean): void;
  /** 桌宠窗上报步态因行为/脚本/手势/坐姿等让位（主进程据此暂停窗移，避免窗口空走） */
  reportRoamingBlocked?(blocked: boolean): void;
  /** v7.8 Task 6：主窗设置「停止并回到默认位置」→ 停止漫步并安全归位（返回是否已受理） */
  returnRoamingHome?(): Promise<boolean>;
  /** v7.12：桌宠主动提议“现在去散步”（仅用户已在设置开启漫步时生效） */
  requestRoamingNow?(): Promise<boolean>;
  /** v7.13：点击/征询期间暂缓漫步窗移（毫秒；0 提前解除） */
  holdRoaming?(durationMs: number): void;
  /** v7.12：桌宠主动提议“去小剧场”（经主进程舞台窗；旧主进程可缺省） */
  openTheater?(): void;
  /** v7.9 Task 5：桌宠窗订阅主进程 approach 会话状态（只读快照；不写窗口）。 */
  onApproachEvent?(cb: (event: PetApproachEvent) => void): () => void;
  /** v7.9 Task 5：桌宠窗读取当前绑定中的 approach 状态快照（仅当前 pet sender）。 */
  getApproachEvent?(): Promise<PetApproachEvent | null>;
  /** v7.9 Task 5：桌宠窗取消/暂停/确认当前主进程 approach 会话（仅当前 pet sender）。 */
  controlApproach?(request: PetApproachControlRequest): Promise<boolean>;
  /** v7.9 Task 6：桌宠窗订阅主进程外部只读失效信号（仅白名单 reason/当前会话；非法载荷忽略）。 */
  onApproachExternalSignal?(cb: (signal: PetApproachExternalSignal) => void): () => void;
  /** 主窗：请求中断表演；requestId 缺省停止全部，返回是否找到活动请求 */
  cancelDirective(requestId?: string): Promise<boolean>;
  /** 桌宠窗订阅停止通知；requestId 缺省表示全部活动 */
  onDirectiveCancel(cb: (requestId?: string) => void): () => void;
  /** v6.3 M1：桌宠窗上报指令执行回执（主进程按 requestId 配对） */
  reportDirectiveReceipt(receipt: PetPerformanceReceipt): void;
}

