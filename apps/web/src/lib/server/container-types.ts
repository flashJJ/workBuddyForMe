import type { DatabaseInstance, createWorkflowRepository } from '@wbfm/database';
import type { SecretCipher } from '@wbfm/core/secrets';
import type { ServiceDeps, ServicePortReport } from '@wbfm/core/services';
import type {
  createAssistantsService,
  createAttachmentService,
  createCharacterCardService,
  createConversationService,
  createContentPackService,
  createDocumentService,
  createKnowledgeService,
  createModelService,
  createModPackService,
  createMotionService,
  createPendingConfirmations,
  createPermissionService,
  createProjectService,
  createProviderHealthService,
  createProviderService,
  createSettingsService,
  createSearchService,
  createStageSceneService,
  createTaskGrantRegistry,
  createTaskRunnerService,
  createVrmAvatarService,
} from '@wbfm/core/services';
import type {
  createChatOrchestrator,
  createContextCompactionService,
  createProjectSuggestionService,
} from '@wbfm/core/chat';
import type { createBranchService } from '@wbfm/core/branch';
import type { createMilestoneService } from '@wbfm/core/emotion';
import type { createAgentRunService } from '@wbfm/core/agents';
import type { createMeetingClosureService, createMeetingService } from '@wbfm/core/meeting';
import type { createEndpointService, createRateLimiter } from '@wbfm/core/serving';
import type { createFlowRunService } from '@wbfm/core/flow';
import type { createIngestionPipeline } from '@wbfm/core/ingestion';
import type {
  createCompileRunnerService,
  createKnowledgeGovernanceService,
} from '@wbfm/core/knowledge';
import type { createMcpOAuthService, createMcpRegistry } from '@wbfm/core/mcp';
import type { createMemoryService } from '@wbfm/core/memory';
import type { createMemoryWorkspaceService } from '@wbfm/core/workspace';
import type { createSchedulesService } from '@wbfm/core/scheduler';
import type { createEventTriggersService, createEventUsageService } from '@wbfm/core/event';
import type { createToolBreaker, createToolRuntime } from '@wbfm/core/tools';
import type { createSkillService } from '@wbfm/core/skills';
import type { createApprovalRegistry, createWorkSignalHub } from '@wbfm/core/work-signal';
import type {
  createRunCompletionService,
  createStagePlanService,
  createWorkPlanService,
} from '@wbfm/core/work-plan';
import type {
  createRunGraphService,
  createSessionExportService,
  createSessionLogService,
} from '@wbfm/core/session-log';
import type { createCapabilityService } from '@wbfm/core/capabilities';
import type { createSubagentProviderRegistry, createSubagentRunService } from '@wbfm/core/agents';
import type { createAuditService } from '@wbfm/core/governance';
import type { createStoryLineServices } from './story-line-wiring';

/**
 * v2.7：服务容器契约外迁（拆分守行数门禁）。
 * 字段全部由工厂 ReturnType 推导，避免两处手写类型漂移。
 */
export interface ServiceContainer {
  /** v7.63：完整服务依赖（Ops MCP 端点复用同一运行时/确认令牌/审计） */
  deps: ServiceDeps;
  /** v7.70 ARC-04：启动端口清单（ServiceDeps 25 端口 required/optional + 装配状态） */
  servicePorts: ServicePortReport;
  db: DatabaseInstance;
  cipher: SecretCipher;
  providers: ReturnType<typeof createProviderService>;
  providerHealth: ReturnType<typeof createProviderHealthService>;
  models: ReturnType<typeof createModelService>;
  settings: ReturnType<typeof createSettingsService>;
  search: ReturnType<typeof createSearchService>;
  audit: ReturnType<typeof createAuditService>;
  assistants: ReturnType<typeof createAssistantsService>;
  characterCards: ReturnType<typeof createCharacterCardService>;
  stageScenes: ReturnType<typeof createStageSceneService>;
  conversations: ReturnType<typeof createConversationService>;
  /** v7.40：项目成册（Project 实体与会话归属） */
  projects: ReturnType<typeof createProjectService>;
  /** v7.43：项目智能归类只读建议（不自动写归属） */
  projectSuggestions: ReturnType<typeof createProjectSuggestionService>;
  /** v4.8：用户显式压缩（上下文面板） */
  contextCompaction: ReturnType<typeof createContextCompactionService>;
  orchestrator: ReturnType<typeof createChatOrchestrator>;
  ingestion: ReturnType<typeof createIngestionPipeline>;
  knowledgeBases: ReturnType<typeof createKnowledgeService>;
  knowledgeGovernance: ReturnType<typeof createKnowledgeGovernanceService>;
  knowledgeCompile: ReturnType<typeof createCompileRunnerService>;
  documents: ReturnType<typeof createDocumentService>;
  contentPacks: ReturnType<typeof createContentPackService>;
  attachments: ReturnType<typeof createAttachmentService>;
  memories: ReturnType<typeof createMemoryService>;
  storyLine: ReturnType<typeof createStoryLineServices>;
  /** v5.3：虚拟记忆工作区 */
  memoryWorkspace: ReturnType<typeof createMemoryWorkspaceService>;
  schedules: ReturnType<typeof createSchedulesService>;
  eventUsage: ReturnType<typeof createEventUsageService>;
  eventTriggers: ReturnType<typeof createEventTriggersService>;
  mcp: ReturnType<typeof createMcpRegistry>;
  mcpOAuth: ReturnType<typeof createMcpOAuthService>;
  permissions: ReturnType<typeof createPermissionService>;
  confirmations: ReturnType<typeof createPendingConfirmations>;
  approvals: ReturnType<typeof createApprovalRegistry>;
  workSignals: ReturnType<typeof createWorkSignalHub>;
  workPlans: ReturnType<typeof createWorkPlanService>;
  stagePlan: ReturnType<typeof createStagePlanService>;
  branches: ReturnType<typeof createBranchService>;
  completions: ReturnType<typeof createRunCompletionService>;
  sessionLog: ReturnType<typeof createSessionLogService>;
  sessionExport: ReturnType<typeof createSessionExportService>;
  runGraph: ReturnType<typeof createRunGraphService>;
  capabilities: ReturnType<typeof createCapabilityService>;
  subagentProviders: ReturnType<typeof createSubagentProviderRegistry>;
  subagentRuns: ReturnType<typeof createSubagentRunService>;
  /** v5.2 M5：沙箱策略与健康状态 */
  sandbox: import('./sandbox').SandboxRuntime;
  skills: ReturnType<typeof createSkillService>;
  breakers: ReturnType<typeof createToolBreaker>;
  taskGrants: ReturnType<typeof createTaskGrantRegistry>;
  taskRunner: ReturnType<typeof createTaskRunnerService>;
  /** v7.10 Task 5：统一急停全部活跃运行（task/chat/flow/外部代理） */
  stopAllRuns: (source?: import('@wbfm/shared/schemas').TaskCancelSource) => number;
  agentRuns: ReturnType<typeof createAgentRunService>;
  relationshipMilestones: ReturnType<typeof createMilestoneService>;
  meetings: ReturnType<typeof createMeetingService>;
  meetingClosure: ReturnType<typeof createMeetingClosureService>;
  runtime: ReturnType<typeof createToolRuntime>;
  flowRunner: ReturnType<typeof createFlowRunService>;
  flowReliability: import('./flows/flow-reliability-wiring').FlowReliabilityWiring | null;
  flowSchedules: import('./flows/flow-schedule-wiring').FlowScheduleWiring;
  flowTriggers: import('./flows/flow-trigger-wiring').FlowTriggerWiring;
  fileSafety: import('./flows/file-safety-wiring').FileSafetyWiring;
  endpoints: ReturnType<typeof createEndpointService>;
  rateLimiter: ReturnType<typeof createRateLimiter>;
  vrmAvatars: ReturnType<typeof createVrmAvatarService>;
  motions: ReturnType<typeof createMotionService>;
  workflows: ReturnType<typeof createWorkflowRepository>;
  modPacks: ReturnType<typeof createModPackService>;
}
