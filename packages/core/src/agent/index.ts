/** @域 barrel 任务执行 agent 循环/规划/控制（v1.1 M2 域子路径化） */
export { runTaskLoop } from './task-loop';
export {
  createTaskLoopControl,
  type TaskLoopControl,
  type TaskLoopEvent,
  type TaskLoopParams,
} from './control';
export {
  createLlmPlanner,
  TASK_PLANNER_SYSTEM_PROMPT,
  buildPlannerMessages,
  parseDecision,
  PlannerParseError,
} from './llm-planner';
export type {
  TaskPlanner,
  TaskPlannerInput,
  TaskPlanDecision,
  TaskObservation,
} from './types';
export {
  createDesktopActionReadOnlyPorts,
  createBasicDesktopActionVerifyPlanResolver,
  createChannelDesktopActionVerifier,
  type DesktopActionReadOnlyChannel,
  type DesktopActionReadOnlyPorts,
  type DesktopActionReadOnlyPortsInput,
  type DesktopActionVerifyPlan,
  type DesktopActionVerifyPlanResolver,
  type ReadOnlyDesktopVerifyChannel,
  type ChannelDesktopActionVerifierOptions,
} from './desktop-action/index';
