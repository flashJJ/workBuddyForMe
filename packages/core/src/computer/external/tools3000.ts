import { evaluateObservationRequest } from '@wbfm/shared/schemas';
import type { McpToolCallOutcome } from '../../mcp/call/result';
import {
  externalAudit, unavailableResult,
  type ExternalMcpChannel, type ExternalObservationCandidate, type ExternalObservationOptions,
  type ExternalObservationResult,
} from './types';
import {
  externalRefDigest, foldExternalPath, isPathWithinAllowedRoots, isSensitiveExternalPath,
  normalizeExternalPath, relativeDisplayPath,
} from './path-policy';
import {
  parseTools3000SearchOutput, TOOLS3000_ALLOWED_TOOLS, TOOLS3000_SERVER_NAME, validateTools3000Config,
  type NormalizedTools3000Config, type Tools3000ReadonlyConfig,
} from './tools3000-config';

/** v7.9 Task 3：Tools3000 只读搜索适配器（结果恒 unlocated，无屏幕矩形/approachAnchor/点击坐标）。 */
export interface Tools3000ReadonlyDeps {
  channel: ExternalMcpChannel;
  config: Tools3000ReadonlyConfig;
}

export class Tools3000ReadonlyProvider {
  private readonly channel: ExternalMcpChannel;
  private readonly rawConfig: Tools3000ReadonlyConfig;
  private disabledReason: 'whitelist-violation' | null = null;
  private toolsChecked = false;
  private allowedTools = new Set<string>();

  constructor(deps: Tools3000ReadonlyDeps) {
    this.channel = deps.channel;
    this.rawConfig = deps.config;
  }

  private async ensureTools(): Promise<'ok' | 'whitelist-violation' | 'not-installed' | 'timeout' | 'channel-unavailable'> {
    if (this.disabledReason) return this.disabledReason;
    if (this.toolsChecked) return 'ok';
    try {
      const tools = await this.channel.listTools(TOOLS3000_SERVER_NAME);
      const names = Array.isArray(tools) ? tools.map((tool) => tool.name) : [];
      if (names.some((name) => !(TOOLS3000_ALLOWED_TOOLS as readonly string[]).includes(name))) {
        this.disabledReason = 'whitelist-violation';
        return 'whitelist-violation';
      }
      if (!names.includes('search_files') || !names.includes('search_content')) return 'not-installed';
      this.allowedTools = new Set(names);
      this.toolsChecked = true;
      return 'ok';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/ENOENT|not found|找不到|spawn/i.test(message)) return 'not-installed';
      if (/timeout|超时/i.test(message)) return 'timeout';
      return 'channel-unavailable';
    }
  }

  private async callAllowed(
    tool: string,
    args: Record<string, unknown>,
    timeoutMs: number,
    options: ExternalObservationOptions,
  ): Promise<McpToolCallOutcome | null> {
    if (!(TOOLS3000_ALLOWED_TOOLS as readonly string[]).includes(tool)) return null;
    if (!this.allowedTools.has(tool)) return null;
    try {
      return await this.channel.callTool(tool, args, timeoutMs, {
        sideEffecting: false,
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch {
      return null;
    }
  }

  private mapEntries(
    entries: Array<{ path: string; label?: string }>,
    config: NormalizedTools3000Config,
  ): { candidates: ExternalObservationCandidate[]; filtered: number } {
    const candidates: ExternalObservationCandidate[] = [];
    let filtered = 0;
    for (const entry of entries) {
      const normalized = normalizeExternalPath(entry.path);
      if (!normalized || !isPathWithinAllowedRoots(normalized, config.allowedRoots) ||
          isSensitiveExternalPath(normalized)) {
        filtered += 1;
        continue;
      }
      if (candidates.length >= config.maxResults) {
        filtered += 1;
        continue;
      }
      const normalizedKey = foldExternalPath(normalized);
      const ref = `tools3000:${externalRefDigest(normalizedKey)}`;
      if (candidates.some((candidate) => candidate.rawRef === ref)) continue;
      candidates.push({
        provider: 'tools3000',
        rawRef: ref,
        label: relativeDisplayPath(normalized, config.allowedRoots),
        detail: 'tools3000 只读搜索结果（unlocated，仅路径，不生成屏幕坐标）',
        kind: 'file',
        rect: null,
        verificationState: 'unlocated',
        actionable: false,
        unlocated: true,
        confidence: 0.3,
      });
    }
    return { candidates, filtered };
  }

  async searchFiles(
    input: { query: string; scope?: string; limit?: number },
    options: ExternalObservationOptions = {},
  ): Promise<ExternalObservationResult> {
    return this.runSearch('search_files', input, options);
  }

  async searchContent(
    input: { query: string; scope?: string; limit?: number },
    options: ExternalObservationOptions = {},
  ): Promise<ExternalObservationResult> {
    return this.runSearch('search_content', input, options);
  }

  private async runSearch(
    tool: 'search_files' | 'search_content',
    input: { query: string; scope?: string; limit?: number },
    options: ExternalObservationOptions,
  ): Promise<ExternalObservationResult> {
    const checked = validateTools3000Config(this.rawConfig);
    if (!checked.ok) return unavailableResult('tools3000', 'disabled', { auditReason: checked.reason });
    const query = typeof input?.query === 'string' ? input.query.trim() : '';
    if (!query || query.length > 200 ||
        (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50))) {
      return unavailableResult('tools3000', 'invalid-query');
    }
    let scope: string | undefined;
    if (input.scope !== undefined) {
      const normalizedScope = normalizeExternalPath(input.scope);
      if (!normalizedScope || !isPathWithinAllowedRoots(normalizedScope, checked.config.allowedRoots)) {
        return unavailableResult('tools3000', 'invalid-query');
      }
      scope = normalizedScope;
    }
    const decision = evaluateObservationRequest({
      kind: 'uia_tree',
      mode: options.mode ?? 'user_once',
      ...(options.settings ? { settings: options.settings } : {}),
      ...(options.context ? { context: options.context } : {}),
    });
    if (!decision.allowed) return unavailableResult('tools3000', 'observation-denied', { auditReason: decision.reason });
    const toolsState = await this.ensureTools();
    if (toolsState !== 'ok') return unavailableResult('tools3000', toolsState);
    const limit = Math.min(input.limit ?? checked.config.maxResults, checked.config.maxResults);
    const outcome = await this.callAllowed(tool, {
      query,
      limit,
      ...(scope ? { scope } : {}),
    }, checked.config.timeoutMs, options);
    if (!outcome) return unavailableResult('tools3000', 'channel-unavailable');
    if (!outcome.ok || outcome.isError) {
      if (outcome.status === 'cancelled') return unavailableResult('tools3000', 'cancelled');
      if (/timeout|超时/i.test(outcome.output)) return unavailableResult('tools3000', 'timeout');
      return unavailableResult('tools3000', 'channel-unavailable');
    }
    const parsed = parseTools3000SearchOutput(outcome.output);
    if (!parsed) return unavailableResult('tools3000', 'invalid-response');
    const mapped = this.mapEntries(parsed.entries, checked.config);
    const audit = externalAudit('tools3000', mapped.candidates.length === 0 ? 'empty' : 'success', mapped.candidates.length, {
      filteredCount: mapped.filtered,
    });
    if (mapped.candidates.length === 0) {
      return {
        provider: 'tools3000',
        status: 'unavailable',
        reason: 'empty',
        candidates: [],
        audit: { ...audit, result: 'empty', reason: 'empty' },
      };
    }
    return {
      provider: 'tools3000',
      status: 'unlocated',
      candidates: mapped.candidates,
      audit,
    };
  }
}
