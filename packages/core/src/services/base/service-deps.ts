/**
 * v7.35 M4：服务依赖契约（纯类型模块，从 deps.ts 下沉以打破 C1 依赖环）。
 * 仅包含类型导入，不反向依赖任何服务实现；既有引用路径 `services/base/deps` 由 deps.ts 再导出。
 */
import type { DatabaseInstance } from '@wbfm/database';
import type { SecretCipher } from '../../secrets/cipher';
import type { McpRegistry } from '../../mcp/registry';
import type { SkillService } from '../../skills/skill-service';
import type { PermissionService } from '../permission/permission-service';
import type { PendingConfirmations } from '../task/pending-confirmations';
import type { TaskGrantRegistry } from '../task/task-grants';
import type { ToolBreaker } from '../../tools/tool-breaker';
import type { Tool } from '../../tools/types';
import type { PetToolBridge } from '../../tools/types';
import type { ApprovalRegistry } from '../../work-signal/approval-registry';
import type { WorkPlanService } from '../../work-plan/work-plan-service';
import type { SessionLogService } from '../../session-log/session-log-service';
import type { AgentPolicy, TaskCancelSource, TaskRunView } from '@wbfm/shared/schemas';
import type { ArtifactRef, ArtifactWriteInput } from '@wbfm/shared/types';
import type { AuditService } from '../../governance/audit';
import type { SearchService } from '../search';
import type { CapabilityCatalog } from '../../capabilities/catalog/types';

/** v2.18：产物写入最小接口（避免 deps 反向依赖附件服务实现） */
export interface ArtifactWriter {
  saveArtifact(input: ArtifactWriteInput): ArtifactRef;
}

/**
 * v7.37：任务运行器窄端口（由 web 容器注入 taskRunner）。
 * 只依赖 shared 类型，避免 service-deps ↔ agent/control 的类型环；
 * 未提供时聊天回合不拦截任务控制意图、不注入进度块。
 */
export interface TaskRunnerPort {
  stop(runId: string, options?: { source?: TaskCancelSource }): boolean;
  pause(runId: string): boolean;
  resume(runId: string): boolean;
  steer(runId: string, text: string): boolean;
  listActiveRuns(): TaskRunView[];
  isActive(runId: string): boolean;
  activeRunIds(): string[];
}

/** 所有服务共享的依赖：数据库实例与密钥器 */
export interface ServiceDeps {
  db: DatabaseInstance;
  cipher: SecretCipher;
  /** v2.17：联网搜索服务（未提供时 web_search 返回未配置错误） */
  search?: SearchService;
  /** v2.17：能力目录与安装代理（未提供时 capability_* 工具明确拒绝） */
  capabilityCatalog?: CapabilityCatalog;
  /** v2.18：产物写入（未提供时 artifact_write 返回不可用） */
  artifacts?: ArtifactWriter;
  /** v2.17：安装后回写助手 enabledTools（容器在助手服务创建后注入） */
  bindAssistantTools?: (assistantId: string, enabledTools: string[]) => void;
  /** v0.6：MCP 注册表（未提供时 enabledTools 中的 MCP 限定名静默跳过） */
  mcp?: McpRegistry;
  /** v0.6 M2：工具权限服务（HITL 授权记忆） */
  permissions?: PermissionService;
  /** v0.6 M2：HITL 挂起确认注册表（未提供时未授权工具直接拒绝） */
  confirmations?: PendingConfirmations;
  /** v0.6 M3：技能服务（未提供时对话不注入技能模板与预绑定工具） */
  skills?: SkillService;
  /** v0.6 M4：工具熔断器（未提供时不做连续失败降级） */
  breakers?: ToolBreaker;
  /** v0.7 M2：任务级批量授权（remember='task'，仅内存） */
  taskGrants?: TaskGrantRegistry;
  /** v2.7：审批统一收件箱（未提供时工具确认仍走原弹窗，不进入审批中心） */
  approvals?: ApprovalRegistry;
  /** v2.8：目标/计划/待办服务（未提供时 todo_write 与计划提示词不生效） */
  workPlans?: WorkPlanService;
  /** v2.9：追加式事件日志（未提供时对话事件不落日志） */
  events?: SessionLogService;
  /** v2.13：Agent 治理策略读取（返回已钳制策略；未提供时用默认策略） */
  agentPolicy?: () => AgentPolicy;
  /** v2.13 M3：执行审计账本（未提供时治理事件不落账本） */
  audit?: AuditService;
  /** v2.13 M5：运行终态关闭隔离网页会话（桌面控制通道不可用时静默） */
  closeBrowserSession?: (runId: string) => Promise<void>;
  /** v7.10 Task 2/5：运行终态/停止时取消未使用 RouteTicket 并按代际清理（失败不阻断终态） */
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  /** v7.10 Task 5：统一运行控制代际（task/chat/flow/subagent 共用；停止时推进 stopEpoch 并触发中止回调） */
  desktopRunControl?: import('../action-tickets/index').DesktopRunControlRegistry;
  /**
   * v0.8 M1：flow 工具第三来源解析器（已发布工作流 → Tool）。
   * 懒解析：仅在 resolveTool 遇到 flow:<id> 时调用，避免与 FlowRunService 的构造环。
   */
  flowToolResolver?: (workflowId: string) => Tool | null;
  /**
   * v0.8 M3：列出全部已发布流程工具。
   * 对话装配时自动追加到工具表（不改 assistants 白名单表）；懒调用以避开构造环。
   */
  flowToolLister?: () => Tool[];
  /** v6.3 M3：桌宠表演桥（web 容器注入；未提供时不注入 pet_* 工具） */
  pet?: PetToolBridge;
  /** v7.37：任务运行器窄端口（候选 23/24：控制意图与只读进度摘要使用） */
  taskRunner?: TaskRunnerPort;
  /** v7.67 M3：短 TTL 最近观察摘要读取（内存 store；过期/清除返回 null，不写长期记忆） */
  observationScene?: () => import('@wbfm/shared/schemas').ObservationSceneSummary | null;
}
