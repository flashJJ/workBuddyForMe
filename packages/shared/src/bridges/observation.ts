/**
 * v7.67 M2/M3：桌面观察运行时桥契约（主进程观察调度 ↔ 渲染层武装/单次入口/场景事件）。
 *
 * 默认关闭：仅在渲染层按设置显式 configure({ enabled: true }) 后武装；
 * 设置关闭/桌宠关闭/退出即拆除；主进程只做内存帧采集与调度，不落盘、不写日志。
 */
import type {
  ObservationRuntimeStatus,
  ObservationSceneSummary,
  VoiceSettings,
} from '../schemas';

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
> & {
  /** v7.67 M3：当前是否有一次观察正在采集/分析（用于轻指示与停止按钮） */
  observing: boolean;
};

/** v7.67 M3/M5：场景摘要事件（仅内存广播；null 表示清除/暂停/敏感兜底失效） */
export interface ObservationSceneEvent {
  scene: ObservationSceneSummary | null;
  trigger: 'scheduled' | 'user_once' | 'cleared';
}

/** v7.67 M3：从语音设置快照构建武装/单次观察载荷（纯函数，中英文键对齐语义） */
/** 武装快照只读取这些观察设置：调用方可以只传相关字段，便于 React 精准依赖 */
export type ObservationArmSettingsSource = Pick<
  VoiceSettings,
  | 'petObservationEnabled'
  | 'petObservationIntervalSec'
  | 'petObservationScreenshot'
  | 'petCloudVision'
  | 'petPrivacyMode'
>;

export function buildObservationArmSettings(
  settings: ObservationArmSettingsSource | null | undefined,
): ObservationArmSettings {
  return {
    enabled: settings?.petObservationEnabled === true,
    ...(settings?.petObservationIntervalSec !== undefined
      ? { intervalSec: settings.petObservationIntervalSec }
      : {}),
    screenshot: settings?.petObservationScreenshot === true,
    cloudVision: settings?.petCloudVision === true,
    privacy: (settings?.petPrivacyMode ?? 'off') !== 'off',
  };
}

/** preload 通过 contextBridge 暴露的观察桥（window.wbfm.observation） */
export interface WbfmObservationBridge {
  configure(settings: ObservationArmSettings): Promise<ObservationDesktopStatus>;
  pause(): Promise<ObservationDesktopStatus>;
  resume(): Promise<ObservationDesktopStatus>;
  clear(): Promise<ObservationDesktopStatus>;
  /** v7.67 M3：停止在途观察（不清定时设置；松开指示） */
  stop(): Promise<ObservationDesktopStatus>;
  /** v7.67 M3：手动单次“看看我屏幕”；可携带当前设置快照（不依赖已武装） */
  observeOnce(settings?: ObservationArmSettings): Promise<ObservationSceneSummary | null>;
  getStatus(): Promise<ObservationDesktopStatus>;
  /** 订阅主进程单向广播的运行态摘要，返回取消订阅 */
  onStatus(cb: (status: ObservationDesktopStatus) => void): () => void;
  /** v7.67 M3：订阅场景摘要事件，返回取消订阅 */
  onScene(cb: (event: ObservationSceneEvent) => void): () => void;
}
