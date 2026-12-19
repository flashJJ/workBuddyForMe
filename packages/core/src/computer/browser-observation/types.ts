import type { SpatialTarget } from '@wbfm/shared/schemas';

/**
 * v7.10 Task 4：只读观察产出的结构化目标绑定（仅 core 服务端消费）。
 * - target 来自共享 SpatialTargetRegistry（带 targetId/generation/providerIdentity）；
 * - 其余字段仅用于后续动作参数↔目标绑定，不进入模型输出、不落库。
 */
export interface DesktopObservedTargetBinding {
  target: SpatialTarget;
  /** 窗口标题或元素可读名称（脱敏展示/参数匹配用） */
  label?: string;
  /** UIA controlType 或 DOM/ARIA role */
  role?: string;
  /** 隔离浏览器 DOM 稳定引用 */
  elementRef?: string;
  /** 隔离浏览器元素可见文本摘要 */
  textSummary?: string;
  /** UIA 根窗口句柄 */
  windowHandle?: string;
  /** UIA 运行时路径（'window' 表示窗口目标） */
  uiaPath?: string;
}

export interface DesktopObservationPayload {
  targets: DesktopObservedTargetBinding[];
}
