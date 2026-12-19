export {
  JSON_RPC_ERRORS,
  MCP_PROTOCOL_VERSION,
  decodeMessage,
  encodeMessage,
  isNotification,
  isRequest,
  isResponse,
  type JsonRpcErrorObject,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './jsonrpc';
export {
  LineDecoder,
  buildSpawnCommand,
  spawnStdioTransport,
  type StdioTransport,
  type StdioTransportOptions,
} from './stdio-transport';
export {
  createMcpClient,
  sanitizeToolName,
  type McpClient,
  type McpClientOptions,
  type McpServerCapabilities,
} from './client';
export {
  McpRequestError,
  classifyMcpCallFailure,
  type McpCallOptions,
  type McpRequestErrorCode,
  type McpRequestOptions,
  type McpToolCallOutcome,
  type McpToolCallStatus,
} from './call/result';
export type { McpTransport } from './transport';
export { createMcpHttpClient, parseSseDataFrames } from './http-transport';
export { checkMcpRuntime, findChromePath } from './runtime/runtime-check';
export {
  createMcpRegistry,
  type McpOAuthProvider,
  type McpRegistry,
  type McpRegistryCallOutcome,
  type McpRegistryOptions,
} from './registry';
export {
  createMcpOAuthService,
  type McpOAuthService,
} from './oauth/oauth-service';
export { discoverOAuth, type OAuthDiscoveryResult } from './oauth/discovery';
export { createMcpTool } from './mcp-tool';
// v0.9 M3：Flow MCP Server（处理器/描述符/调用上下文）
export {
  handleMcpMessage,
  McpInvalidParamsError,
  type McpServerContext,
  type McpCallResult,
} from './server/mcp-server-core';
export {
  buildFlowMcpName,
  describeFlowAsMcpTool,
  ensureUniqueToolNames,
  type McpToolDescriptor,
} from './server/describe-tool';
export {
  createMcpFlowContext,
  MCP_CALL_TIMEOUT_MS,
  MCP_FLOW_SERVER_INFO,
  type McpFlowContextDeps,
} from './server/mcp-flow-context';
export { runMcpStdio, type McpStdioOptions, type McpStdioHandle } from './server/stdio-adapter';
// v5.7 Pet MCP：固定 7 工具，经本机控制通道 /pet/*
export {
  PET_MCP_TOOLS,
  createPetToolHandlers,
  type PetToolHandler,
} from './server/pet-tools';
export {
  PET_MCP_SERVER_INFO,
  createPetMcpContext,
  type PetMcpContextDeps,
} from './server/pet-context';
