/** @域 barrel 领域类型（v1.1 M2 域子路径化） */
export {
  MEMORY_KINDS,
  MEMORY_STATUSES,
  MEMORY_RECALL_REASONS,
  MEMORY_SCOPES,
  MEMORY_SOURCES,
  MEMORY_VERIFICATION_STATUSES,
} from './memory';
export type {
  Memory,
  MemoryKind,
  MemoryStatus,
  MemoryRecallReason,
  MemoryScope,
  MemorySource,
  MemoryVerificationStatus,
  MemoryEvidence,
  MemoryRuleSuggestion,
  MemoryReviewNotice,
  PendingMemoryConfirmations,
  MemoryChangeEntry,
  MemoryChainEntry,
} from './memory';
export {
  MEMORY_WORKSPACE_ACTORS,
  MEMORY_WORKSPACE_NODE_KINDS,
  MEMORY_WORKSPACE_NODE_STATUSES,
  MEMORY_WORKSPACE_REVIEW_STATUSES,
  MEMORY_WORKSPACE_ACTIONS,
} from './memory-workspace';
export type {
  MemoryWorkspaceActor,
  MemoryWorkspaceNodeKind,
  MemoryWorkspaceNodeStatus,
  MemoryWorkspaceReviewStatus,
  MemoryWorkspaceAction,
  MemoryWorkspaceReviewAction,
  MemoryWorkspaceNode,
  MemoryWorkspaceRevision,
  MemoryWorkspaceLink,
  MemoryWorkspaceEvent,
  MemoryWorkspaceReview,
  MemoryWorkspaceSearchHit,
  MemoryWorkspaceDiffLine,
  MemoryWorkspaceDiff,
  MemoryWorkspaceTreeEntry,
  MemoryWorkspaceWriteInput,
  MemoryWorkspaceAppendInput,
  MemoryDreamSummary,
} from './memory-workspace';
export type {
  Provider,
  ProviderModel,
  DiscoveredModel,
  Assistant,
  Conversation,
  Message,
  MemoryNotice,
  Citation,
  KnowledgeBase,
  DocumentRecord,
  Attachment,
  AppSettings,
  SkillPromptTemplate,
  SkillExample,
  SkillManifest,
  SkillDiskEntry,
  SkillState,
  SkillInfo,
  Timestamped,
} from './domain';
export type {
  Project,
  ProjectSummary,
  ProjectWorkingDirectoryReason,
  ProjectWorkingDirectoryStatus,
  ProjectWorkingDirectoryEntryType,
  ProjectWorkingDirectoryEntry,
  ProjectWorkingDirectoryEntries,
  ProjectWorkingDirectoryImportFailureCode,
  ProjectWorkingDirectoryImportItem,
  ProjectWorkingDirectoryImportResult,
  ProjectWorkingDirectoryPreviewFailureCode,
  ProjectWorkingDirectoryPreviewResult,
  ProjectSuggestion,
  ProjectSuggestionDecision,
  ProjectSuggestionExisting,
  ProjectSuggestionNew,
  ProjectSuggestionNone,
  ProjectBatchSuggestionItem,
  ProjectBatchSuggestionResult,
} from './projects';
export {
  RUN_OUTCOMES,
  RUN_GRAPH_ROOT_KINDS,
  RUN_GRAPH_SCOPES,
  RUN_GRAPH_NODE_KINDS,
  RUN_GRAPH_EDGE_KINDS,
} from './run';
export type {
  RunOutcome,
  RunGraphRootKind,
  RunGraphScope,
  RunGraphNodeKind,
  RunGraphNodeStatus,
  RunGraphEdgeKind,
  RunGraphNode,
  RunGraphEdge,
  RunGraphLane,
  RunGraphSnapshot,
} from './run';
export { STAGE_PLAN_LIMITS } from './stage-plan';
export type { StagePlanStep, StagePlan } from './stage-plan';
export { BRANCH_STATUSES, BRANCH_TERMINAL_STATUSES, BRANCH_LIMITS, BRANCH_LIMIT_RANGES } from './branch';
export type {
  BranchStatus,
  BranchArtifactRef,
  BranchEvidence,
  ConversationBranch,
  BranchAdmissionRejection,
  BranchLimits,
  BranchLimitSettings,
  BranchBudget,
} from './branch';
export type {
  McpServerConfig,
  McpServerInfo,
  McpToolInfo,
  McpRuntimeProbe,
  McpRuntimeStatus,
  McpOAuthStatus,
  McpOAuthStatuses,
  McpOAuthStartResult,
} from './mcp';
export type {
  ProviderConnectionStatus,
  ProviderConnectionCheck,
  ProviderConnectionResult,
} from './provider/connection';
export type {
  SearchSettings,
  WebSearchInput,
  WebSearchResult,
  WebSearchResponse,
  SearchCredentialStatus,
  SearchCredentialsView,
} from './search';
export type { ContentPart, TextContentPart, ImageContentPart } from './content-part';
export type {
  ArtifactRef,
  ArtifactWriteInput,
  ToolEvidence,
  ToolTraceEntry,
  ToolEventPayload,
  ToolCallStatus,
  ToolSubstep,
  ToolSubstepStatus,
  ContentPackSummary,
  ContentPackImportResult,
  ContentPackUpdateCheck,
  DocumentComparisonSectionStats,
  DocumentComparisonTableStats,
  DocumentComparisonSummary,
  DocumentComparisonResult,
} from './tool';

export * from './barrels/flow';
export * from './barrels/meeting';
export type { PermissionLevel, PermissionAction, ToolPermission } from './permission';
export type { StageSceneRecord } from './stage';
export * from './story-line';
export {
  CONVERSATION_FACT_KINDS,
  TASK_CHECKPOINT_STATUSES,
} from './memory';
export type {
  ConversationFact,
  ConversationFactKind,
  MemoryAuditEntry,
  MemoryConsolidateSummary,
  MemoryLifecycleStats,
  TaskCheckpoint,
  TaskCheckpointStatus,
  TaskCheckpointTodo,
  TaskCheckpointTodoStatus,
} from './memory';
export * from './self';
