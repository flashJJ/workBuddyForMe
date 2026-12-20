/** v7.9 Task 3：可选外部只读观察适配器（Tools3000 / Windows-MCP），默认 disabled。 */
export * from './types';
export { normalizeExternalPath, isPathWithinAllowedRoots, isSensitiveExternalPath, externalRefDigest } from './path-policy';
export {
  parseWindowsMcpSnapshot,
  windowsMcpElementsToCandidates,
  WINDOWS_MCP_PROVIDER,
  type WindowsMcpSnapshotElement,
  type WindowsMcpParsedSnapshot,
} from './windows-mcp-snapshot';
export {
  WindowsMcpReadonlyProvider,
  validateWindowsMcpReadonlyConfig,
  buildWindowsMcpReadonlySpawnSpec,
  WINDOWS_MCP_READONLY_PACKAGE_VERSION,
  WINDOWS_MCP_READONLY_ALLOWED_TOOLS,
  type WindowsMcpReadonlyConfig,
  type WindowsMcpReadonlyDeps,
  type WindowsMcpObserveQuery,
  type WindowsMcpReadonlyConfigCheck,
  type NormalizedWindowsMcpReadonlyConfig,
} from './windows-mcp-readonly';
export { Tools3000ReadonlyProvider, type Tools3000ReadonlyDeps } from './tools3000';
export {
  validateTools3000Config,
  buildTools3000SpawnSpec,
  parseTools3000SearchOutput,
  TOOLS3000_SERVER_NAME,
  TOOLS3000_PACKAGE_VERSION,
  TOOLS3000_ALLOWED_TOOLS,
  type Tools3000ReadonlyConfig,
  type NormalizedTools3000Config,
  type Tools3000ConfigCheck,
} from './tools3000-config';
