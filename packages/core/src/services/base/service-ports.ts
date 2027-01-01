import type { ServiceDeps } from './service-deps';

/**
 * v7.70 ARC-04：ServiceDeps 端口清单（启动端口清单唯一真源）。
 * 记录每个端口的 required/optional 性质、职责与缺省降级、以及启动装配来源；
 * `Record<keyof ServiceDeps, ...>` 强制穷尽：ServiceDeps 增删端口而本表未同步时编译失败。
 */
export type ServicePortKey = keyof ServiceDeps;
export type ServicePortKind = 'required' | 'optional';

export interface ServicePortMeta {
  kind: ServicePortKind;
  /** 端口职责 / 缺省时的降级行为 */
  purpose: string;
  /** 启动时由谁装配（运维排查用） */
  wiredBy: string;
}

export const SERVICE_PORT_MANIFEST: Record<ServicePortKey, ServicePortMeta> = {
  db: { kind: 'required', purpose: '数据库实例（全部服务读写）', wiredBy: 'container.build(initDatabase())' },
  cipher: { kind: 'required', purpose: '密文加解密（模型密钥/凭据）', wiredBy: 'container.build(resolveCipher())' },
  search: { kind: 'optional', purpose: '联网搜索；缺省时 web_search 返回未配置', wiredBy: 'container.build → createSearchService' },
  capabilityCatalog: { kind: 'optional', purpose: '能力目录与安装代理；缺省时 capability_* 工具拒绝', wiredBy: 'container.build → createCapabilityCatalog' },
  artifacts: { kind: 'optional', purpose: '产物写入；缺省时 artifact_write 不可用', wiredBy: 'container.build → createAttachmentService' },
  bindAssistantTools: { kind: 'optional', purpose: '安装后回写助手 enabledTools；缺省时由调用方自行写回', wiredBy: 'container.build → assistants.update' },
  mcp: { kind: 'optional', purpose: 'MCP 注册表；缺省时 MCP 工具不注入', wiredBy: 'container.build → createMcpRegistry' },
  permissions: { kind: 'optional', purpose: '工具权限/授权记忆；缺省时未授权工具直接拒绝', wiredBy: 'container.build → createPermissionService' },
  confirmations: { kind: 'optional', purpose: 'HITL 挂起确认；缺省时未授权工具直接拒绝', wiredBy: 'container.build → createPendingConfirmations' },
  skills: { kind: 'optional', purpose: '技能服务；缺省时不注入技能模板与预绑定工具', wiredBy: 'container.build → createSkillService' },
  breakers: { kind: 'optional', purpose: '工具熔断器；缺省时不做连续失败降级', wiredBy: 'container.build → createToolBreaker' },
  taskGrants: { kind: 'optional', purpose: '任务级批量授权（内存）；缺省时无任务级记住', wiredBy: 'container.build → createTaskGrantRegistry' },
  approvals: { kind: 'optional', purpose: '审批统一收件箱；缺省时确认走原弹窗', wiredBy: 'container.build → createApprovalRegistry' },
  workPlans: { kind: 'optional', purpose: '目标/计划/待办；缺省时 todo_write 不生效', wiredBy: 'container.build → createWorkPlanService' },
  events: { kind: 'optional', purpose: '追加式事件日志；缺省时对话事件不落日志', wiredBy: 'container.build → createSessionLogService' },
  agentPolicy: { kind: 'optional', purpose: 'Agent 治理策略读取；缺省时用默认策略', wiredBy: 'container.build → settingsService.get().agentPolicy' },
  audit: { kind: 'optional', purpose: '执行审计账本；缺省时治理事件不落账', wiredBy: 'container.build → createAuditService' },
  closeBrowserSession: { kind: 'optional', purpose: '运行终态关闭隔离网页会话；缺省时跳过', wiredBy: 'container.build → browser-session-close' },
  cancelRunTickets: { kind: 'optional', purpose: '运行终态取消未使用 RouteTicket；缺省时跳过', wiredBy: 'container.build → cancelWebDesktopActionRun' },
  desktopRunControl: { kind: 'optional', purpose: '统一运行控制代际；缺省时无停止代际中止', wiredBy: 'container.build → DesktopRunControlRegistry' },
  flowToolResolver: { kind: 'optional', purpose: 'flow 工具懒解析；缺省时不注入 flow:<id> 工具', wiredBy: 'container.build → flowRunner.resolveAsTool' },
  flowToolLister: { kind: 'optional', purpose: '列出已发布流程工具；缺省时不追加流程工具', wiredBy: 'container.build → flowRunner.listPublishedTools' },
  pet: { kind: 'optional', purpose: '桌宠表演桥；缺省时不注入 pet_* 工具', wiredBy: 'container.build → createPetServerBridge' },
  taskRunner: { kind: 'optional', purpose: '任务运行器窄端口；缺省时不拦截任务控制意图', wiredBy: 'container.build → createTaskRunnerService' },
  observationScene: { kind: 'optional', purpose: '最近观察摘要；缺省时返回 null', wiredBy: 'container.build → observation/scene-store' },
};

export interface ServicePortStatus extends ServicePortMeta {
  key: ServicePortKey;
  wired: boolean;
}

export interface ServicePortReport {
  declared: number;
  required: number;
  optional: number;
  wired: number;
  missingRequired: string[];
  missingOptional: string[];
  ports: ServicePortStatus[];
}

/** 按清单检查实际 deps：区分“必需端口缺失”（装配错误）与“可选端口缺省”（能力降级） */
export function inspectServicePorts(deps: ServiceDeps): ServicePortReport {
  const ports: ServicePortStatus[] = (Object.keys(SERVICE_PORT_MANIFEST) as ServicePortKey[]).map((key) => ({
    key,
    ...SERVICE_PORT_MANIFEST[key],
    wired: deps[key] !== undefined,
  }));
  return {
    declared: ports.length,
    required: ports.filter((port) => port.kind === 'required').length,
    optional: ports.filter((port) => port.kind === 'optional').length,
    wired: ports.filter((port) => port.wired).length,
    missingRequired: ports.filter((port) => port.kind === 'required' && !port.wired).map((port) => port.key),
    missingOptional: ports.filter((port) => port.kind === 'optional' && !port.wired).map((port) => port.key),
    ports,
  };
}

/** 启动摘要一行（供服务启动日志使用；不含任何配置值） */
export function formatServicePortSummary(report: ServicePortReport): string {
  const missing = report.missingOptional.length > 0 ? report.missingOptional.join(', ') : '无';
  return (
    `[ports] ${report.wired}/${report.declared} wired` +
    `（required ${report.required - report.missingRequired.length}/${report.required}；missing optional: ${missing}）`
  );
}

/** 启动时输出端口清单摘要；必需端口缺失时额外报错（不阻断启动，由调用面显式失败） */
export function logServicePorts(report: ServicePortReport): void {
  console.info(formatServicePortSummary(report));
  if (report.missingRequired.length > 0) {
    console.error(`[ports] 缺少必需服务端口：${report.missingRequired.join(', ')}`);
  }
}
