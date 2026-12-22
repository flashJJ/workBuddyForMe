/** 单一默认值来源：所有工具默认值只在此处声明一次。 */
export const DESKTOP_ACTION_DEFAULTS = Object.freeze({
  mouseClickButton: 'left', mouseClickDouble: false,
  mouseScrollDx: 0, mouseScrollDy: 0,
  appLaunchArgs: Object.freeze([] as string[]), browserTypeClear: false,
  browserReadMaxChars: 8000, browserObserveMaxElements: 80,
  browserOpenAllowDomains: Object.freeze([] as string[]), browserOpenDenyDomains: Object.freeze([] as string[]),
  screenSnapshotScope: 'fullscreen', uiaListMaxNodes: 200,
} as const);
/** 受信任字段 denylist（仅作用于不可信 rawArgs；出现即拒绝、不静默剥离）。 */
export const TRUSTED_ARG_FIELDS = Object.freeze([
  'grantId', 'ticketId', 'approved', 'approvedBy', 'observationGeneration', 'policyHash',
  'runGeneration', 'runId', 'callId', 'attemptId', 'stopEpoch', 'argsHash', 'bodyHash',
  'leaseUntil', 'allowDomains', 'denyDomains',
] as const);
export const TRUSTED_ARG_FIELD_SET: ReadonlySet<string> = new Set<string>(TRUSTED_ARG_FIELDS);
