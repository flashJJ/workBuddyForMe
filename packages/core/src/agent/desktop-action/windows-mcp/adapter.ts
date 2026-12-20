import type { ActionPolicyDecision } from '@wbfm/shared/schemas';
import type { ExternalMcpChannel } from '../../../computer';
import { evaluateDesktopActionPolicy } from '../../../governance/desktop/desktop-action-policy';
import {
  buildWindowsMcpBackendSpawnSpec,
  validateWindowsMcpBackendConfig,
  WINDOWS_MCP_BACKEND_KNOWN_TOOLS,
  WINDOWS_MCP_BACKEND_PACKAGE_VERSION,
  type NormalizedWindowsMcpBackendConfig,
  type WindowsMcpBackendConfig,
} from './config';
import {
  isWindowsMcpReadOnlyTool,
  normalizeWindowsMcpToolOutcome,
  type WindowsMcpActionResult,
  type WindowsMcpObservation,
} from './normalize';

/**
 * v7.10 Task 6：Windows-MCP 执行后端适配器（默认 disabled；模型不得直调原始复合工具）。
 * - 工具发现与调用共用同一白名单/参数策略（evaluateDesktopActionPolicy）；
 * - 额外工具 / 未固定版本 / 遥测未关 / 未知 mode / 越界路径 fail-closed；
 * - 写/删除/启动/交互等 ask 风险必须由受信 approve 回调确认，否则零调用；
 * - 取消/超时/断连沿用 McpClient 的 outcome_unknown 分类；审计只留固定字段。
 */
export const WINDOWS_MCP_BACKEND_AUDIT_LIMIT = 64;

export interface WindowsMcpBackendAudit {
  at: number;
  tool: string;
  mode: string | null;
  decision: ActionPolicyDecision['decision'] | 'blocked';
  reasonCode: string;
  risk: string;
  status: WindowsMcpActionResult['status'] | 'blocked';
}

export interface WindowsMcpBackendInvokeInput {
  tool: string;
  args: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface WindowsMcpBackendInvokeResult {
  ok: boolean;
  blocked?: boolean;
  reasonCode?: string;
  policy: ActionPolicyDecision | null;
  actionResult?: WindowsMcpActionResult;
  observation?: WindowsMcpObservation;
}

export interface WindowsMcpBackendDeps {
  channel: ExternalMcpChannel;
  config: WindowsMcpBackendConfig;
  /** 受信审批回调（对应 HITL/任务授权）；缺省一律拒绝 ask 动作。 */
  approve?: (input: {
    tool: string;
    args: Record<string, unknown>;
    policy: ActionPolicyDecision;
  }) => boolean | Promise<boolean>;
  now?: () => number;
}

function sanitizeReason(value: unknown): string {
  return typeof value === 'string' && /^[A-Z0-9_.:-]{1,60}$/.test(value) ? value : 'unknown';
}

export class WindowsMcpDesktopBackend {
  private readonly channel: ExternalMcpChannel;
  private readonly rawConfig: WindowsMcpBackendConfig;
  private readonly approve?: WindowsMcpBackendDeps['approve'];
  private readonly now: () => number;
  private readonly audits: WindowsMcpBackendAudit[] = [];
  private initialized = false;
  private disabledReason: string | null = null;
  private allowedTools = new Set<string>();
  private normalizedConfig: NormalizedWindowsMcpBackendConfig | null = null;

  constructor(deps: WindowsMcpBackendDeps) {
    this.channel = deps.channel;
    this.rawConfig = deps.config;
    this.approve = deps.approve;
    this.now = deps.now ?? Date.now;
  }

  configGate():
    | { ok: true; config: NormalizedWindowsMcpBackendConfig }
    | { ok: false; reason: string } {
    if (this.disabledReason) return { ok: false, reason: this.disabledReason };
    const checked = validateWindowsMcpBackendConfig(this.rawConfig);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    return { ok: true, config: checked.config };
  }

  spawnSpec(): ReturnType<typeof buildWindowsMcpBackendSpawnSpec> {
    return buildWindowsMcpBackendSpawnSpec(this.rawConfig);
  }

  recentAudit(): WindowsMcpBackendAudit[] {
    return this.audits.map((entry) => ({ ...entry }));
  }

  private record(input: WindowsMcpBackendAudit): void {
    this.audits.push(input);
    if (this.audits.length > WINDOWS_MCP_BACKEND_AUDIT_LIMIT) this.audits.shift();
  }

  /** 工具发现与白名单核对：任何额外/未知工具立即 fail-closed 并保持 disabled。 */
  async initialize(): Promise<{ ok: boolean; tools: string[]; reason?: string }> {
    const gate = this.configGate();
    if (!gate.ok) return { ok: false, tools: [], reason: gate.reason };
    if (this.initialized) return { ok: true, tools: [...this.allowedTools] };
    let listed: Array<{ name: string }>;
    try {
      listed = await this.channel.listTools('windows-mcp');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const reason = /ENOENT|not found|spawn/i.test(message) ? 'not-installed' : 'channel-unavailable';
      this.disabledReason = reason;
      return { ok: false, tools: [], reason };
    }
    const names = Array.isArray(listed) ? listed.map((tool) => tool.name) : [];
    const allowed = new Set(gate.config.allowlist);
    const unknownOrExtra = names.some((name) =>
      !allowed.has(name) || !(WINDOWS_MCP_BACKEND_KNOWN_TOOLS as readonly string[]).includes(name));
    if (unknownOrExtra) {
      this.disabledReason = 'whitelist-violation';
      return { ok: false, tools: [], reason: 'whitelist-violation' };
    }
    if (names.length === 0) {
      this.disabledReason = 'not-installed';
      return { ok: false, tools: [], reason: 'not-installed' };
    }
    this.allowedTools = allowed;
    this.normalizedConfig = gate.config;
    this.initialized = true;
    return { ok: true, tools: names };
  }

  async invoke(input: WindowsMcpBackendInvokeInput): Promise<WindowsMcpBackendInvokeResult> {
    const gate = this.configGate();
    if (!gate.ok) return { ok: false, blocked: true, reasonCode: gate.reason, policy: null };
    if (!input || typeof input.tool !== 'string' || !input.args || typeof input.args !== 'object' ||
        Array.isArray(input.args)) {
      return { ok: false, blocked: true, reasonCode: 'invalid-request', policy: null };
    }
    if (!this.initialized) {
      const init = await this.initialize();
      if (!init.ok) {
        return { ok: false, blocked: true, reasonCode: init.reason ?? 'not-initialized', policy: null };
      }
    }
    const config = this.normalizedConfig ?? gate.config;
    if (!this.allowedTools.has(input.tool)) {
      this.record({
        at: this.now(), tool: input.tool.slice(0, 60), mode: null,
        decision: 'blocked', reasonCode: 'TOOL_NOT_ALLOWLISTED', risk: 'critical', status: 'blocked',
      });
      return { ok: false, blocked: true, reasonCode: 'TOOL_NOT_ALLOWLISTED', policy: null };
    }
    const policy = evaluateDesktopActionPolicy({
      server: 'windows-mcp',
      toolName: input.tool,
      permissionMode: config.permissionMode,
      args: input.args,
      policy: config.policy,
      workspacePath: config.workspacePath,
      platform: 'win32',
    });
    const mode = typeof input.args.mode === 'string' ? input.args.mode.slice(0, 40) : null;
    if (policy.decision === 'deny') {
      this.record({
        at: this.now(), tool: input.tool, mode, decision: 'deny',
        reasonCode: sanitizeReason(policy.reasonCode), risk: policy.risk, status: 'blocked',
      });
      return { ok: false, blocked: true, reasonCode: policy.reasonCode, policy };
    }
    if (policy.decision === 'ask') {
      let approved = false;
      if (this.approve) {
        try {
          approved = await this.approve({ tool: input.tool, args: input.args, policy });
        } catch {
          approved = false;
        }
      }
      if (!approved) {
        this.record({
          at: this.now(), tool: input.tool, mode, decision: 'ask',
          reasonCode: sanitizeReason(policy.reasonCode), risk: policy.risk, status: 'blocked',
        });
        return { ok: false, blocked: true, reasonCode: 'APPROVAL_REQUIRED', policy };
      }
    }
    const timeoutMs = Number.isInteger(input.timeoutMs) && (input.timeoutMs as number) >= 100
      && (input.timeoutMs as number) <= 120_000 ? (input.timeoutMs as number) : config.timeoutMs;
    const sideEffecting = !isWindowsMcpReadOnlyTool(input.tool) || policy.decision === 'ask';
    let outcome = null;
    try {
      outcome = await this.channel.callTool(input.tool, input.args, timeoutMs, {
        sideEffecting,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    } catch {
      outcome = null;
    }
    const normalized = normalizeWindowsMcpToolOutcome(input.tool, input.args, outcome);
    this.record({
      at: this.now(), tool: input.tool, mode, decision: policy.decision,
      reasonCode: sanitizeReason(policy.reasonCode), risk: policy.risk, status: normalized.actionResult.status,
    });
    return {
      ok: normalized.actionResult.ok,
      policy,
      actionResult: normalized.actionResult,
      ...(normalized.observation ? { observation: normalized.observation } : {}),
    };
  }

  packageVersion(): string {
    return WINDOWS_MCP_BACKEND_PACKAGE_VERSION;
  }
}
