/**
 * v7.14：能力清单单一真源（Capability Manifest）的类型契约。
 *
 * 清单把「用户可见能力 → 设置字段 → 就绪判定 → 修复动作 → 傻瓜包目标值」收在一处；
 * 具体设置 key 由 scripts/check-capability-manifest.mjs 与治理测试校验必须存在于当前
 * AppSettings / VoiceSettings 默认值。后续版本改名/删除受管字段必须同步更新清单与别名。
 */

export const CAPABILITY_IDS = [
  'chat',
  'embedding',
  'tts',
  'asr',
  'avatar',
  'pet',
  'memory',
  'self',
  'script',
  'proactive',
  'search',
  'mcp',
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export const CAPABILITY_PACK_IDS = ['desktop-companion', 'offline-voice', 'workbench'] as const;
export type CapabilityPackId = (typeof CAPABILITY_PACK_IDS)[number];

export const FIX_ACTION_IDS = [
  'bind-default-model',
  'open-onboarding',
  'add-embedding-model',
  'switch-tts-to-edge',
  'enable-voice-quickstart',
  'start-offline-voice-pack',
  'apply-companion-pack',
  'open-pet-window',
] as const;
export type FixActionId = (typeof FIX_ACTION_IDS)[number];

export type SettingsDomain = 'app' | 'voice';

export interface SettingBinding {
  domain: SettingsDomain;
  key: string;
}

/** 绑定构造器（统一写法，门禁脚本按既定模式解析校验） */
export const appKey = (key: string): SettingBinding => ({ domain: 'app', key });
export const voiceKey = (key: string): SettingBinding => ({ domain: 'voice', key });

export interface EnabledByRule {
  mode: 'all' | 'any';
  fields: readonly SettingBinding[];
}

export interface PackTarget {
  setting: SettingBinding;
  value: unknown;
}

/** 傻瓜包目标值构造器（门禁脚本按既定模式解析校验） */
export const target = (setting: SettingBinding, value: unknown): PackTarget => ({ setting, value });

export interface CapabilitySpec {
  id: CapabilityId;
  labelKey: string;
  descriptionKey: string;
  /** 可选能力未配置时不催促用户（就绪中心仍展示状态） */
  optional: boolean;
  /** 开关语义：all=全部为真才视为开启；any=任一为真即开启；缺省=恒启用（如 chat） */
  enabledBy?: EnabledByRule;
  /** 能力拥有的其他设置字段（可被 packTargets 写入，且必须登记在此） */
  managedFields?: readonly SettingBinding[];
  dependsOn: readonly CapabilityId[];
  fixActions: readonly FixActionId[];
  packTargets?: Partial<Record<CapabilityPackId, readonly PackTarget[]>>;
  introducedIn: string;
  renamedFrom?: readonly string[];
  deprecatedAt?: string;
}

export interface CapabilityPackSpec {
  id: CapabilityPackId;
  /** 受管字段/目标语义变化时递增；旧版本记录落后时提示可选升级 */
  version: number;
  labelKey: string;
  descriptionKey: string;
  includes: readonly CapabilityId[];
  defaultRecommended?: boolean;
  upgradeStrategy: 'fill-missing';
}

export interface FixActionSpec {
  id: FixActionId;
  labelKey: string;
  targets: readonly CapabilityId[];
  executor: 'server' | 'client';
}

/** 判型辅助：清单定义统一经此包一层，门禁脚本按 defineCapability({ ... }) 分块解析 */
export function defineCapability(spec: CapabilitySpec): CapabilitySpec {
  return spec;
}

export type ReadinessStatus = 'ready' | 'off' | 'degraded' | 'blocked';

export interface CapabilityAppSettingsView {
  defaultChatModelId?: string | null;
  defaultEmbeddingModelId?: string | null;
  selfMemoryEnabled?: boolean;
  selfReflectEnabled?: boolean;
  selfIdleExpressionEnabled?: boolean;
  selfInitiativeEnabled?: boolean;
  memoryWorkspaceEnabled?: boolean;
  memoryWorkspaceDreamingEnabled?: boolean;
  eventsEnabled?: boolean;
  [key: string]: unknown;
}

export interface CapabilityVoiceSettingsView {
  ttsEnabled?: boolean;
  ttsEngine?: string;
  ttsModel?: string;
  asrEnabled?: boolean;
  asrEngine?: string;
  inputMode?: string;
  avatarEnabled?: boolean;
  petEnabled?: boolean;
  proactiveEnabled?: boolean;
  [key: string]: unknown;
}

export interface CapabilitySettingsView {
  app: CapabilityAppSettingsView;
  voice: CapabilityVoiceSettingsView;
}

export interface CapabilitySignals {
  /** 默认对话模型已有效绑定（模型存在且所属供应商启用） */
  chatModelReady: boolean;
  /** 存在任意可用 chat 模型（启用供应商下，可被 bind-default-model 绑定） */
  hasUsableChatModel: boolean;
  embeddingModelReady: boolean;
  hasUsableEmbeddingModel: boolean;
  localTtsReady: boolean;
  localAsrReady: boolean;
  /** 在线 TTS 是否可用（当前仅腾讯云凭据判定；Edge 免密钥恒可用） */
  onlineTtsReady: boolean;
  /** 是否运行在桌面端（Web 无桌宠窗口） */
  desktopBridge: boolean;
  /** 桌面端桌宠窗口是否已打开（未知时省略，不催促） */
  petWindowOpen?: boolean;
  searchReady: boolean;
  mcpServerCount: number;
}

export interface CapabilityReadinessSnapshot {
  settings: CapabilitySettingsView;
  signals: CapabilitySignals;
  generatedAt?: number;
}

export interface CapabilityFix {
  action: FixActionId;
  labelKey: string;
  executor: 'server' | 'client';
}

export interface CapabilityReadinessEntry {
  id: CapabilityId;
  status: ReadinessStatus;
  reasonKey?: string;
  reasonParams?: Record<string, string | number>;
  fix?: CapabilityFix;
  optional: boolean;
}

export interface CapabilityReadinessResult {
  manifestVersion: number;
  capabilities: CapabilityReadinessEntry[];
  blocked: CapabilityId[];
  degraded: CapabilityId[];
  generatedAt: number;
}

/** GET /api/capabilities/readiness 响应：就绪结果 + 已应用傻瓜包状态与升级提示 */
export interface CapabilityReadinessResponse extends CapabilityReadinessResult {
  appliedPacks: CapabilityPacksState;
  pendingUpgrades: PackUpgradeStatus[];
  packs: readonly CapabilityPackSpec[];
}

export interface AppliedPackRecord {
  version: number;
  appliedAt: number;
  fields: string[];
  /** 上次写入的字段值快照（fieldId → 值），用于识别用户后续手工覆盖 */
  values: Record<string, unknown>;
  /** 被判定为用户覆盖而跳过的字段（非 force 时持续尊重） */
  overrides: string[];
}

export interface CapabilityPacksState {
  version: 1;
  applied: Partial<Record<CapabilityPackId, AppliedPackRecord>>;
}

export interface PackPatchField {
  domain: SettingsDomain;
  key: string;
  value: unknown;
  capabilityId: CapabilityId;
}

export interface PackPatch {
  packId: CapabilityPackId;
  version: number;
  fields: PackPatchField[];
  app: Record<string, unknown>;
  voice: Record<string, unknown>;
}

export interface PackApplyResult {
  packId: CapabilityPackId;
  version: number;
  changed: boolean;
  appliedFields: string[];
  skippedFields: string[];
  unchangedFields: string[];
  state: CapabilityPacksState;
}

export interface PackUpgradeStatus {
  packId: CapabilityPackId;
  fromVersion: number;
  toVersion: number;
}

export type ClientActionId = 'open-onboarding' | 'open-pet-window';

export interface CapabilityRepairResult {
  capabilityId: CapabilityId;
  action: FixActionId;
  changed: boolean;
  clientAction?: ClientActionId;
  detail?: string;
  started?: { asr?: boolean; tts?: boolean };
}
