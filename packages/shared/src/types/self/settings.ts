/**
 * v5.8 桌宠自我体系设置（AppSettings 交叉引入，避免 domain.ts 继续膨胀）。
 * 缺省值由 core 的 DEFAULT_SETTINGS 提供；全部字段可选，旧档缺少时按默认处理。
 */
export interface SelfSettingsFields {
  /** 自我档案 + 自传体记忆 + 注入总开关（缺省 true） */
  selfMemoryEnabled?: boolean;
  /** 离线反思开关（缺省 true） */
  selfReflectEnabled?: boolean;
  /** 自发小动作开关（缺省 true，低频；安静/睡眠/专注静默） */
  selfIdleExpressionEnabled?: boolean;
  /** 心愿驱动主动发起开关（缺省 false，需显式开启） */
  selfInitiativeEnabled?: boolean;
  /** 每日主动发起上限 1–10（缺省 3） */
  selfInitiativeDailyLimit?: number;
  /** 两次主动发起最小间隔 30–1440 分钟（缺省 180） */
  selfInitiativeMinGapMinutes?: number;
}
