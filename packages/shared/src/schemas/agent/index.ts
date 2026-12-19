/** @域 barrel agent：v2.16 子能力集中入口（纯 re-export） */
export * from './agent';
export * from './agent-binding';
export * from './desktop-action';
export * from './desktop/action-contract';
export {
  parseStrictJsonObject,
  isPlainObject,
  validateJsonTree,
  findTrustedFieldPath,
  type StrictJsonErrorCode,
  type StrictJsonParseResult,
} from './desktop-action-json';
export * from './internal/control';
export * from './agent-permission';
export * from './agent-policy';
export * from './subagent';
