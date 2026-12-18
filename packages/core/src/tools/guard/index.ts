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
  authorizeAndExecuteToolCall,
  createGuardedToolExecutor,
  type GuardedToolExecutor,
  type GuardedToolErrorCode,
  type GuardedToolExecutionInput,
  type GuardedToolExecutionResult,
} from './guarded-tool-executor';
