/** 能力包基础枚举与签名策略常量（从 capability.ts 拆出以控行数）。 */
export const CAPABILITY_KINDS = [
  'skill',
  'mcp',
  'workflow',
  'pet-action',
  'event-script',
  'report-widget',
  'motion-pack',
  'scene-pack',
  'prop-pack',
  'wallpaper-pack',
  'content-pack',
] as const;
export type CapabilityKind = (typeof CAPABILITY_KINDS)[number];

export const CAPABILITY_PERMISSIONS = [
  'skill:install',
  'mcp:connect',
  'workflow:install',
  'pet:action',
  'events:write',
  'report:widget',
  'motion:pack',
  'scene:pack',
  'prop:pack',
  'wallpaper:pack',
  'content:pack',
] as const;
export type CapabilityPermission = (typeof CAPABILITY_PERMISSIONS)[number];

export const CAPABILITY_STATUSES = ['enabled', 'disabled'] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

/** v2.12：签名策略（默认 warn；off 显式跳过验签） */
export const CAPABILITY_SIGNATURE_POLICIES = ['off', 'warn', 'require'] as const;
export type CapabilitySignaturePolicy = (typeof CAPABILITY_SIGNATURE_POLICIES)[number];

/** v2.12：验签结果五态（unchecked 仅用于 UI 展示，不在验签结果中出现） */
export const CAPABILITY_SIGNATURE_STATUSES = [
  'none',
  'valid',
  'untrusted',
  'invalid',
  'malformed',
] as const;
export type CapabilitySignatureStatus = (typeof CAPABILITY_SIGNATURE_STATUSES)[number];
export type CapabilitySignatureViewStatus = CapabilitySignatureStatus | 'unchecked';

export const CAPABILITY_TRUSTED_KEYS_MAX = 20;

/**
 * v7.70 SEC-02：安装前必须预览并显式确认的高风险类型。
 * mcp 启用时会以当前用户权限启动声明的本地命令；skill 会写入技能目录并被运行时加载。
 */
export const CAPABILITY_INSTALL_CONFIRM_KINDS = ['mcp', 'skill'] as const;

export function isCapabilityInstallConfirmKind(kind: CapabilityKind): boolean {
  return (CAPABILITY_INSTALL_CONFIRM_KINDS as readonly string[]).includes(kind);
}
