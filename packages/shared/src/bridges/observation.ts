/**
 * v7.67 M2：桌面观察运行时桥契约（主进程观察调度 ↔ 渲染层武装）。
 *
 * 默认关闭：仅在渲染层按设置显式 configure({ enabled: true }) 后武装；
 * 设置关闭/桌宠关闭/退出即拆除；主进程只做内存帧采集与调度，不落盘、不写日志。
 */
import type { ObservationRuntimeStatus } from '../schemas';

/** 渲染层交给主进程的武装快照（仅白名单字段，不含模型/密钥） */
export interface ObservationArmSettings {
  enabled: boolean;
  /** 观察间隔（秒）；主进程按 normalizeObservationIntervalSec 归一 */
  intervalSec?: number;
  /** 截图授权（evaluateObservationRequest kind=screenshot 唯一来源） */
  screenshot?: boolean;
  /** 云端视觉独立授权（双锁之第二锁） */
  cloudVision?: boolean;
  /** 现有隐私模式开关（任一非 off 模式视为隐私开启） */
  privacy?: boolean;
}

/** 桌面主进程运行态摘要（模型部分由 GET /api/pet/observation/status 提供，不在此伪造） */
export type ObservationDesktopStatus = Pick<
  ObservationRuntimeStatus,
  'permission' | 'paused' | 'active' | 'audits'
>;

/** preload 通过 contextBridge 暴露的观察桥（window.wbfm.observation） */
export interface WbfmObservationBridge {
  configure(settings: ObservationArmSettings): Promise<ObservationDesktopStatus>;
  pause(): Promise<ObservationDesktopStatus>;
  resume(): Promise<ObservationDesktopStatus>;
  clear(): Promise<ObservationDesktopStatus>;
  getStatus(): Promise<ObservationDesktopStatus>;
  /** 订阅主进程单向广播的运行态摘要，返回取消订阅 */
  onStatus(cb: (status: ObservationDesktopStatus) => void): () => void;
}
