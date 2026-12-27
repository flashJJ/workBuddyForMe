/** v7.56：WBFM Ops 只读控制面（注册表执行 / 有效配置解释 / 稳定工具面） */
export { WBFM_OPS_TOOL_NAMES, type WbfmOpsToolName } from './names';
export {
  WBFM_OPS_TOOLS,
  WBFM_OPS_TOOL_LIST,
  wbfmDescribeTool,
  wbfmExecuteTool,
  wbfmExplainTool,
  wbfmHelpTool,
  wbfmPreviewTool,
} from './tools';
export { createOpsRuntime, createOpsToolBridge, type OpsExecuteContext, type OpsRuntime } from './execute';
export { explainEffectiveConfig } from './explain';
export { runReadCommand } from './handlers';
export {
  buildOpsMcpManifest,
  invokeOpsMcpTool,
  isOpsMcpClientAllowed,
  opsMcpToolName,
  readAllowedOpsMcpClients,
  readOpsMcpEndpointConfig,
  type OpsMcpEndpointConfig,
  type OpsMcpInvokeInput,
  type OpsMcpToolDescriptor,
} from './mcp/adapter';
export {
  handleOpsMcpJsonRpc,
  type OpsMcpJsonRpcRequest,
  type OpsMcpJsonRpcResponse,
} from './mcp/http-server';
