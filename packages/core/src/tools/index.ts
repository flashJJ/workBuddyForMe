/** @域 barrel 工具运行时/内置工具/熔断（v1.1 M2 域子路径化） */
export {
  createToolRuntime,
  computerChannel,
  computerObservationProvider,
  computerBrowserObservationProvider,
  type ToolRuntime,
  type ResolvedTool,
  type BuiltTools,
  type BuildToolsViewOptions,
} from './tool-runtime';
export {
  CAPABILITY_SESSION_TYPES,
  CHAT_MEMORY_TOOLS,
  CHAT_PET_TOOLS,
  COLLAB_DESKTOP_SCOPE_TOOLS,
  TASK_COMPUTER_BUILTIN_TOOLS,
  assistantCapabilityOf,
  compileSessionCapabilityView,
  emptySessionCapabilityView,
  type AssistantCapabilityConfig,
  type BlockedCapabilityTool,
  type CapabilityRuntimeInputs,
  type CapabilitySession,
  type CapabilitySessionTool,
  type CapabilityToolEntry,
  type CapabilityToolOrigin,
  type CompileCapabilityViewInput,
  type SessionCapabilityView,
} from './capability-view';
export {
  buildEffectiveCapabilityInput,
  buildRuntimeEffectiveCapability,
  readCapabilityScopeFromDb,
  type BuildEffectiveCapabilityOptions,
  type CapabilityRuntimeSnapshot,
  type CapabilityScopeSettings,
} from './capability-view/runtime-scope';
export { describeMcpTool, describeTool } from './descriptor';
export {
  executeToolCall,
  executeCall,
  executeEntryToolCall,
  executeEntryCall,
  parseToolArgs,
  summarizeArgs,
  clipSummary,
  type EntryToolErrorCode,
  type EntryToolExecutionOptions,
} from './tool-executor';
export {
  toToolDefinitions,
  ToolArgError,
  type Tool,
  type ToolResult,
  type ToolResultImage,
  type ToolContext,
  type ToolMap,
  type PetToolBridge,
  type PetToolConfigBridge,
  type PetToolConfigSnapshot,
  type PetToolBudget,
  type PetToolSession,
} from './types';
export { PET_PERFORM_TOOLS } from './pet/perform-tools';
export { currentTimeTool } from './current-time-tool';
export { storyRecallTool } from './story-line/story-recall-tool';
export { knowledgeSearchTool } from './knowledge-search-tool';
export { WBFM_OPS_TOOL_NAMES, WBFM_OPS_TOOLS, WBFM_OPS_TOOL_LIST } from '../ops';
export { webSearchTool } from './web/web-search-tool';
export {
  capabilitySearchTool,
  capabilityInstallTool,
} from './capability/capability-tools';
export { artifactWriteTool } from './artifact/artifact-write-tool';
export { diagramRenderTool } from './diagram/diagram-render-tool';
export { fetchWebpageTool, htmlToText } from './fetch-webpage-tool';
export { extractMainContent } from './html-extractor';
export {
  createScreenSnapshotTool,
  screenSnapshotTool,
} from './computer/screen-snapshot-tool';
export { createBrowserTools } from './computer/browser-tools';
export {
  createToolBreaker,
  type ToolBreaker,
  type ToolBreakerSnapshot,
  type ToolBreakerOptions,
  type BreakerStatus,
} from './tool-breaker';
export {
  debugExecuteTool,
  DEBUG_MCP_TIMEOUT_MS,
  type DebugExecuteParams,
} from './debug-executor';
export {
  maybeSpillOutput,
  readSpill,
  spillHash,
  SPILL_THRESHOLD_CHARS,
  SPILL_PREVIEW_CHARS,
  type SpillResult,
} from './spill';
export {
  isBlockedIp,
  assertSafeUrlLiteral,
  resolveAndAssertHost,
  ipv4ToInt,
  parseIpv6,
  SsrfBlockedError,
} from './ssrf-guard';
export {
  ActionContextError,
  createActionContext,
  validateActionContext,
  authorizeAndExecuteToolCall,
  createGuardedToolExecutor,
  type ActionContext,
  type ActionContextErrorCode,
  type ActionContextValidation,
  type ActionApproval,
  type ActionProviderIdentity,
  type CreateActionContextInput,
  type GuardedToolExecutor,
  type GuardedToolDispatchInput,
  type GuardedToolErrorCode,
  type GuardedToolExecutionInput,
  type GuardedToolExecutionResult,
  buildServerActionContext,
  type BuildServerActionContextInput,
  createDesktopActionDispatch,
  type DesktopWriteDispatchFn,
  type DesktopWriteDispatchOptions,
  authorizeDesktopExecution,
  type AuthorizeDesktopExecutionInput,
  type DesktopAuthorizationErrorCode,
  type DesktopAuthorizationFailure,
  type DesktopAuthorizationResult,
  type DesktopAuthorizationSuccess,
  type DesktopExecutionAuthorization,
  type DesktopRunState,
  type DesktopRunStateProvider,
  type DesktopTargetRevalidator,
  type TargetRecheckResult,
  TOOL_ENTRY_IDS,
  TOOL_ENTRY_MATRIX,
  getToolEntryDescriptor,
  type ToolEntryId,
  type ToolEntryDescriptor,
  type DesktopWriteEntryMode,
  classifyWriteResponse,
  isWriteConfirmedSucceeded,
  type ClassifyWriteResponseInput,
  type WriteDispatchClassification,
  type WriteDispatchOutcome,
  type WriteDispatchPhase,
  buildTaskStepDispatchEnvelope,
  persistTaskStepDispatchMarker,
  ticketHashPrefix,
  type BuildDispatchEnvelopeInput,
  type PersistDispatchMarkerResult,
} from './guard';
export {
  TARGET_GUARD_FAILURE_CODES,
  createUiaTargetReobservePort,
  createBrowserTargetReobservePort,
  createChannelTargetReobservePorts,
  evaluateActionTargetGuard,
  createDesktopActionTargetRevalidator,
  createChannelDesktopActionTargetRevalidator,
  planDesktopActionExecution,
  executeDesktopAction,
  type ActionTargetReobservePort,
  type ActionTargetReobserveRequest,
  type ActionTargetGuardInput,
  type ActionTargetGuardResult,
  type ObservedActionTarget,
  type TargetGuardFailureCode,
  type TargetReobserveResult,
  type DesktopActionTargetRevalidatorOptions,
  type ChannelDesktopActionTargetRevalidatorInput,
  type ReadOnlyDesktopTargetChannel,
  type DesktopActionChannel,
  type DesktopActionChannelPlan,
  type DesktopActionExecutionInput,
  type DesktopActionPlanResult,
  type DesktopActionInvokeOutcome,
  type DesktopActionExecutionPorts,
  type ExecuteDesktopActionInput,
  type DesktopActionExecutionResult,
  type DesktopCoordinateBinding,
  type DesktopExecutionCapabilities,
} from './computer/target-guard';
