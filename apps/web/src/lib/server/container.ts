import {
  initDatabase, createWorkflowRepository,
  createWorkflowEndpointRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  createAssistantsService,
  createAttachmentService,
  createCharacterCardService,
  createStageSceneService,
  createConversationService,
  createContentPackService, createDocumentService,
  createKnowledgeService,
  createModelService,
  createVrmAvatarService,
  createMotionService,
  createModPackService,
  createPendingConfirmations,
  createPermissionService, createProjectService,
  createProviderHealthService,
  createProviderService,
  createSettingsService,
  createSearchService,
  createTaskGrantRegistry,
  createTaskRunnerService,
  DesktopRunControlRegistry, recoverInterruptedRunJobs, repairDanglingBindings, inspectServicePorts, logServicePorts,
  type ServiceDeps,
} from '@wbfm/core/services';
import { createChatOrchestrator, createContextCompactionService, createProjectSuggestionService } from '@wbfm/core/chat';
import { createCapabilityServiceForApp } from './capability-wiring';
import { createSubagentRunsForApp } from './subagent-wiring';
import { createStopAllRuns } from './desktop-action/stop-all-runs';
import { createSandboxRuntime } from './sandbox';
import { createMilestoneService } from '@wbfm/core/emotion';
import { createAgentRunService, createSubagentProviderRegistry } from '@wbfm/core/agents';
import { createMeetingClosureService } from '@wbfm/core/meeting';
import { createStoryLineServices, reconcileStoryLineOnStartup } from './story-line-wiring';
import { createMeetingServices } from './meeting/meeting-memory-wiring';
import { createAgentClientsProvider, createAgentPlanContextResolver, createAgentTaskContextResolver } from './agent-clients-provider';
import { createEndpointService, createRateLimiter } from '@wbfm/core/serving';
import { createFlowRuntimeWiring } from './flows/flow-runtime-wiring';
import { createFlowRunnerWiring } from './flows/flow-runner-wiring';
import { createFileSafetyWiring } from './flows/file-safety-wiring';
import { setActionTicketAuditSink } from './internal';
import { cancelWebDesktopActionRun, wireDesktopPerformance } from './desktop-action';
import { seedFlowDefaults } from './flows/seed-flow-defaults';
import { createIngestionPipeline } from '@wbfm/core/ingestion';
import { createCompileRunnerService, createKnowledgeGovernanceService } from '@wbfm/core/knowledge';
import { createMcpOAuthService, createMcpRegistry } from '@wbfm/core/mcp';
import { createMemoryWorkspaceService } from '@wbfm/core/workspace';
import { createSchedulesService } from '@wbfm/core/scheduler';
import {
  createEventUsageService,
  createEventTriggersService,
} from '@wbfm/core/event';
import { createSkillService } from '@wbfm/core/skills';
import { registerExitCleanup } from './container-exit';
import { ensureServerScheduler } from './server-scheduler';
import { closeBrowserSession } from './browser-session-close';
import { createToolBreaker, createToolRuntime } from '@wbfm/core/tools';
import { createPetServerBridge } from '@/features/pet/capabilities';
import { createWebCipher, type SecretCipher } from '@wbfm/core/secrets';
import { createApprovalRegistry, createWorkSignalHub } from '@wbfm/core/work-signal';
import { createRunCompletionService, createStagePlanService, createWorkPlanService } from '@wbfm/core/work-plan';
import { createRunGraphService, createSessionExportService, createSessionLogService } from '@wbfm/core/session-log';
import { createRecoveredBranchService } from '@wbfm/core/branch';
import { createCapabilityCatalog } from '@wbfm/core/capabilities';
import { createAuditService } from '@wbfm/core/governance';
import type { ServiceContainer } from './container-types'; import { getRecentObservationScene } from './observation/scene-store'; export type { ServiceContainer };
/**
 * dev 模式下 Next 按需编译/HMR 会重新求值本模块，模块级 container 会重置为 null，
 * 导致 SSE 长连接持有旧 flowRunner（含人工等待器）而 POST 路由拿到新实例。
 * 因此单例只放在 globalThis 上，**不再保留模块级副本**：
 * 同一进程里本文件可能被打进多个路由 chunk，各 chunk 的模块级变量会各自漂移，
 * 重建容器后旧 chunk 仍拿旧实例（旧 SQLite 连接不释放，Windows 下数据根删不掉）。
 */
const globalHolder = globalThis as { __WBFM_SERVICE_CONTAINER__?: ServiceContainer };
function readContainer(): ServiceContainer | null {
  return globalHolder.__WBFM_SERVICE_CONTAINER__ ?? null;
}
function writeContainer(value: ServiceContainer | null): void {
  if (value) globalHolder.__WBFM_SERVICE_CONTAINER__ = value;
  else delete globalHolder.__WBFM_SERVICE_CONTAINER__;
}
function resolveCipher(): SecretCipher {
  // Electron 可在启动前通过全局注入 safeStorage 桥接密码器（见 Task 30）
  const bridge = (globalThis as { __WBFM_CIPHER__?: SecretCipher }).__WBFM_CIPHER__;
  if (bridge) return bridge;
  return createWebCipher();
}
function build(db: DatabaseInstance, cipher: SecretCipher): ServiceContainer {
  reconcileStoryLineOnStartup(db); const audit = createAuditService(db); setActionTicketAuditSink(audit);
  // v2.8：进程启动即收敛上次残留的非终态运行，避免幽灵 running/queued（v7.10：先建审计供 outcome_unknown 写入）
  const recovered = recoverInterruptedRunJobs(db, audit);
  const recoveredCount = recovered.tasks + recovered.agents + recovered.messages + recovered.documents + recovered.subagents;
  if (recoveredCount > 0) console.info(`[recovery] 已收敛中断运行：任务 ${recovered.tasks}，协作 ${recovered.agents}，流式消息 ${recovered.messages}，文档 ${recovered.documents}，外部代理 ${recovered.subagents}`);
  const ownerId = `web-${process.pid}-${Date.now()}`;
  const mcpOAuth = createMcpOAuthService({ db, cipher });
  const mcp = createMcpRegistry(db, { cipher, oauth: mcpOAuth });
  const permissions = createPermissionService({ db, cipher });
  const confirmations = createPendingConfirmations();
  const approvals = createApprovalRegistry();
  const skills = createSkillService({ db }); const breakers = createToolBreaker();
  const taskGrants = createTaskGrantRegistry();
  const search = createSearchService({ db, cipher });
  const deps: ServiceDeps = { db, cipher, search, mcp, permissions, confirmations, approvals, skills, breakers, taskGrants, observationScene: () => getRecentObservationScene() };
  const motionsService = createMotionService(db);
  deps.pet = createPetServerBridge(db, motionsService);
  const attachments = createAttachmentService(deps); deps.artifacts = attachments; deps.audit = audit;
  const desktopRunControl = new DesktopRunControlRegistry();
  deps.closeBrowserSession = closeBrowserSession; deps.cancelRunTickets = cancelWebDesktopActionRun; deps.desktopRunControl = desktopRunControl; const { stopPerformance } = wireDesktopPerformance(deps, desktopRunControl);
  const settingsService = createSettingsService(deps);
  // v5.2 M5：沙箱运行时（策略/健康/审计），供外部代理与状态 API 复用
  const sandbox = createSandboxRuntime({ db, audit, settings: settingsService });
  deps.agentPolicy = () => settingsService.get().agentPolicy!;
  const sessionLog = createSessionLogService(deps); deps.events = sessionLog;
  const sessionExport = createSessionExportService(deps, sessionLog);
  const subagentProviders = createSubagentProviderRegistry();
  const runtime = createToolRuntime(deps);
  const workSignals = createWorkSignalHub({ approvals });
  const workPlans = createWorkPlanService(deps, { onChange: (plan) => workSignals.ingestPlan(plan) });
  deps.workPlans = workPlans;
  const completions = createRunCompletionService(deps);
  const taskRunner = createTaskRunnerService(
    deps,
    runtime,
    (run, event) => {
      workSignals.ingestTask(run, event);
      const data = event.data as { type?: unknown };
      sessionLog.record({
        scope: 'task',
        scopeId: run.id,
        type: typeof data?.type === 'string' ? data.type : event.event,
        payload: event.data,
      });
    },
    { ownerId, onComplete: (run) => completions.completeTask(run), runControl: desktopRunControl, stopPerformance },
  ); deps.taskRunner = taskRunner; // v7.37：任务控制意图与只读进度摘要经窄端口读取/控制活跃运行
  // v1.4：协作角色生产通道（须在 flowRunner 前构造——agent 节点执行经 startFlowNode 发起协作）
  const assistants = createAssistantsService(deps);
  // v2.17 M4：能力安装成功后回写助手白名单（下一轮 buildTools 生效）
  deps.bindAssistantTools = (assistantId, enabledTools) => assistants.update(assistantId, { enabledTools });
  const knowledgeBases = createKnowledgeService(deps);
  const agentClientsFactory = { deps, runtime, assistants, knowledgeBases };
  const agentRuns = createAgentRunService({
    db, clientsProvider: createAgentClientsProvider(agentClientsFactory),
    resolvePlanContext: createAgentPlanContextResolver(agentClientsFactory),
    resolveTaskContext: createAgentTaskContextResolver(agentClientsFactory),
    planReviewEnabled: () => settingsService.get().agentPlanReviewEnabled !== false,
    onEvent: (run, event) => {
      workSignals.ingestAgent(run, event);
      sessionLog.record({
        scope: 'agent',
        scopeId: run.id,
        type: event.event,
        payload: event.data,
      });
    },
    onComplete: (run) => completions.completeAgent(run),
    ownerId,
  });
  // 会议与普通聊天共享记忆服务；会议仍共用模型/角色卡人格，与协作分账。
  const { memories, meetings } = createMeetingServices(deps, assistants);
  // v0.8：flow 运行服务（内部复用 runtime；回填 resolver 打破构造环，
  // resolveTool 仅在实际遇到 flow:<id> 时懒调用）
  const workflows = createWorkflowRepository(db);
  // v2.11：能力包 effect 需要动作服务；复用上方同一实例
  const capabilities = createCapabilityServiceForApp({ deps, skills, mcp, workflows, motions: motionsService });
  // v2.17 M4：能力目录复用同一能力服务（同一份安装/验签/回滚语义）
  deps.capabilityCatalog = createCapabilityCatalog({ capabilities });
  // v0.9：端点仓储同时供 flowRunner（策略快照）与端点服务（管理/鉴权）使用，必须同一实例
  const endpointRepo = createWorkflowEndpointRepository(db);
  let flowRuntime: ReturnType<typeof createFlowRuntimeWiring> | null = null;
  const { runs: flowRuns, flowRunner } = createFlowRunnerWiring({
    db,
    deps,
    runtime,
    workflows,
    endpoints: endpointRepo,
    ...(agentRuns ? { agentRuns } : {}),
    onEvent: (run, event, title) => {
      workSignals.ingestFlow(run, event, title);
      sessionLog.record({
        scope: 'flow',
        scopeId: run.id,
        type: event.type,
        payload: event,
      });
      if (event.type === 'run_succeeded' || event.type === 'run_failed' || event.type === 'run_cancelled') {
        const latest = flowRuns.getRun(run.id);
        if (latest) flowRuntime?.reliability.service.onRunTerminal(latest);
      }
    },
  });
  seedFlowDefaults(db, workflows);
  deps.flowToolResolver = (workflowId) => flowRunner.resolveAsTool(workflowId); deps.flowToolLister = () => flowRunner.listPublishedTools();
  const endpoints = createEndpointService({ endpoints: endpointRepo, workflows });
  const rateLimiter = createRateLimiter();
  const stageScenes = createStageSceneService(deps);
  const modPacks = createModPackService({ db, stageScenes }); const schedules = createSchedulesService(deps);
  const meetingClosure = createMeetingClosureService({ db, workflows, flowRunner, schedules }); const branches = createRecoveredBranchService(deps);
  const subagentRuns = createSubagentRunsForApp({ deps, providers: subagentProviders, approvals, workSignals, sessionLog, completions, sandbox });
  const stopAllRuns = createStopAllRuns({ desktopRunControl, ...(deps.cancelRunTickets ? { cancelRunTickets: deps.cancelRunTickets } : {}), taskRunner, flowRunner, subagentRuns, stopPerformance: (source, reason) => stopPerformance({ source, reason }) });
  const runtimeWiring = createFlowRuntimeWiring({
    db,
    workflows,
    runs: flowRuns,
    flowRunner,
    endpoints: endpointRepo,
    cipher,
    audit,
  });
  flowRuntime = runtimeWiring;
  return {
    deps, endpoints, rateLimiter, db,
    servicePorts: inspectServicePorts(deps),
    cipher,
    mcp,
    mcpOAuth,
    permissions,
    confirmations,
    approvals,
    workSignals,
    workPlans,
    stagePlan: createStagePlanService(deps), branches,
    completions,
    sessionLog,
    sessionExport,
    runGraph: createRunGraphService(deps),
    capabilities,
    subagentProviders, subagentRuns, stopAllRuns,
    sandbox,
    skills,
    breakers,
    taskGrants,
    taskRunner,
    agentRuns,
    relationshipMilestones: createMilestoneService(deps),
    meetings,
    meetingClosure,
    runtime,
    flowRunner,
    flowReliability: runtimeWiring.reliability,
    flowSchedules: runtimeWiring.schedules, flowTriggers: runtimeWiring.triggers,
    fileSafety: createFileSafetyWiring(db),
    providers: createProviderService(deps),
    providerHealth: createProviderHealthService(deps),
    models: createModelService(deps),
    settings: settingsService,
    audit,
    search,
    assistants,
    characterCards: createCharacterCardService(deps),
    stageScenes,
    conversations: createConversationService(deps), projects: createProjectService(deps), projectSuggestions: createProjectSuggestionService(deps),
    contextCompaction: createContextCompactionService(deps), orchestrator: createChatOrchestrator(deps),
    ingestion: createIngestionPipeline(deps),
    knowledgeBases,
    knowledgeGovernance: createKnowledgeGovernanceService(deps),
    knowledgeCompile: createCompileRunnerService(deps),
    documents: createDocumentService(deps), contentPacks: createContentPackService(deps),
    attachments,
    memories, storyLine: createStoryLineServices(db, memories, audit, deps, assistants),
    memoryWorkspace: createMemoryWorkspaceService(deps),
    schedules,
    eventUsage: createEventUsageService(deps),
    eventTriggers: createEventTriggersService(deps),
    vrmAvatars: createVrmAvatarService(db),
    motions: motionsService,
    workflows,
    modPacks,
  };
}
/** 获取服务单例：首次访问时初始化文件数据库与全部业务服务 */
export function getServices(): ServiceContainer {
  const existing = readContainer();
  if (existing) return existing;
  const created = build(initDatabase(), resolveCipher());
  writeContainer(created);
  registerExitCleanup(created.mcp);
  // v2.13 M4：服务端常驻调度接管定时 Agent（测试环境不启动）
  if (process.env.NODE_ENV !== 'test') ensureServerScheduler(created);
  // 按仓储现状对齐 MCP 连接（异步，不阻塞首请求）
  created.mcp.reconcile();
  // 技能包启动对齐：播种内置示例 + 扫盘登记（本地文件扫描，同步快速完成）
  created.skills.reconcile();
  repairDanglingBindings(created.db); logServicePorts(created.servicePorts); // v7.55 悬空归一；v7.70 启动端口清单摘要
  return created;
}
/** 仅供测试：替换/清空容器 */
export function __setContainerForTest(value: ServiceContainer | null): void {
  writeContainer(value);
}
/** 仅供测试：基于内存/临时库快速装配 */
export function __buildContainerForTest(db: DatabaseInstance, cipher: SecretCipher) {
  const created = build(db, cipher);
  writeContainer(created);
  return created;
}
