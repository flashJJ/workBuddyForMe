/** v7.10 Task 0：桌面写工具守卫骨架（ActionContext 工厂 + 默认拒绝执行器） */
export {
  ActionContextError,
  createActionContext,
  validateActionContext,
  type ActionContext,
  type ActionContextErrorCode,
  type ActionContextValidation,
  type ActionApproval,
  type ActionProviderIdentity,
  type CreateActionContextInput,
} from './action-context';
export {
  classifyWriteResponse,
  isWriteConfirmedSucceeded,
  type ClassifyWriteResponseInput,
  type WriteDispatchClassification,
  type WriteDispatchOutcome,
  type WriteDispatchPhase,
} from './write-response';
export {
  buildTaskStepDispatchEnvelope,
  persistTaskStepDispatchMarker,
  ticketHashPrefix,
  type BuildDispatchEnvelopeInput,
  type PersistDispatchMarkerResult,
} from './dispatch-envelope';
export {
  TOOL_ENTRY_IDS,
  TOOL_ENTRY_MATRIX,
  getToolEntryDescriptor,
  isToolEntryId,
  type ToolEntryId,
  type ToolEntryDescriptor,
  type DesktopWriteEntryMode,
} from './entry-matrix';
export {
  authorizeAndExecuteToolCall,
  createGuardedToolExecutor,
  type GuardedToolExecutor,
  type GuardedToolDispatchInput,
  type GuardedToolErrorCode,
  type GuardedToolExecutionInput,
  type GuardedToolExecutionResult,
} from './guarded-tool-executor';
export {
  buildServerActionContext,
  type BuildServerActionContextInput,
} from './action-context-builder';
export {
  createDesktopActionDispatch,
  type DesktopWriteDispatchFn,
  type DesktopWriteDispatchOptions,
} from './desktop-write-dispatch';
export {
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
} from './desktop-execution-authorizer';
