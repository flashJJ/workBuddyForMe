import { SCHEMA_LIMITS } from '@wbfm/shared/constants';
import {
  resolveEffectiveCapabilityView,
  type AssistantCapabilityScopeOverrides,
  type CapabilityMcpServerStatus,
  type CapabilityToolCandidate,
  type EffectiveCapabilityInput,
  type EffectiveCapabilityView,
  type GlobalCapabilityDefaults,
  type ProjectCapabilityScopeRule,
} from '@wbfm/shared/capability-scope';
import type { KnowledgeBaseSource } from '@wbfm/shared/chat-context';
import { createSettingsRepository } from '@wbfm/database';
import {
  resolveAssistantCapabilityScopes,
  resolveGlobalDefaultNames,
  resolveProjectCapabilityScopes,
} from '../../services/settings/settings-resolvers';
import type { ServiceDeps } from '../../services/base/service-deps';
import { ALL_TOOLS } from '../catalog';

const SETTINGS_KEY = 'app-settings';

export interface CapabilityScopeSettings {
  globalDefaults: Required<{
    knowledgeBaseIds: string[];
    skillNames: string[];
    toolNames: string[];
    mcpServerNames: string[];
  }> &
    GlobalCapabilityDefaults;
  assistantScopes: Record<string, AssistantCapabilityScopeOverrides>;
  projectScopes: Record<string, ProjectCapabilityScopeRule>;
}

const EMPTY_SCOPE_SETTINGS = (): CapabilityScopeSettings => ({
  globalDefaults: { knowledgeBaseIds: [], skillNames: [], toolNames: [], mcpServerNames: [] },
  assistantScopes: {},
  projectScopes: {},
});

/** v7.53：从 settings KV 读取并钳制能力作用域设置（db 缺省安全回落空设置） */
export function readCapabilityScopeFromDb(
  db: ServiceDeps['db'] | null | undefined,
): CapabilityScopeSettings {
  if (!db) return EMPTY_SCOPE_SETTINGS();
  const raw = createSettingsRepository(db).getJson<Record<string, unknown>>(SETTINGS_KEY, {});
  if (!raw || typeof raw !== 'object') return EMPTY_SCOPE_SETTINGS();
  return {
    globalDefaults: {
      knowledgeBaseIds: resolveGlobalDefaultNames(
        raw.globalDefaultKnowledgeBaseIds,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_KNOWLEDGE_BASES,
      ),
      skillNames: resolveGlobalDefaultNames(
        raw.globalDefaultSkillNames,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS,
      ),
      toolNames: resolveGlobalDefaultNames(
        raw.globalDefaultToolNames,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS,
      ),
      mcpServerNames: resolveGlobalDefaultNames(
        raw.globalDefaultMcpServerNames,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_MCP_SERVERS,
      ),
    },
    assistantScopes: resolveAssistantCapabilityScopes(raw.assistantCapabilityScopes),
    projectScopes: resolveProjectCapabilityScopes(raw.projectCapabilityScopes),
  };
}

export interface CapabilityRuntimeSnapshot {
  settings: CapabilityScopeSettings;
  enabledSkillNames: string[];
  knownSkillNames: string[];
  skillTools: Record<string, string[]>;
  toolCandidates: CapabilityToolCandidate[];
  mcpServerStatus: Record<string, CapabilityMcpServerStatus>;
}

type CapabilityRuntimeDeps = Partial<
  Pick<ServiceDeps, 'db' | 'skills' | 'mcp' | 'flowToolLister'>
>;

/** v7.53：汇总运行时能力来源（设置 + 技能状态 + 内置/流程/MCP 工具可用性） */
export function collectCapabilityRuntime(deps: CapabilityRuntimeDeps): CapabilityRuntimeSnapshot {
  const settings = readCapabilityScopeFromDb(deps.db);
  const enabledSkillNames: string[] = [];
  const knownSkillNames: string[] = [];
  const skillTools: Record<string, string[]> = {};
  for (const skill of deps.skills?.list() ?? []) {
    knownSkillNames.push(skill.name);
    if (!skill.enabled || !skill.manifest) continue;
    enabledSkillNames.push(skill.name);
    const allowed = (skill.manifest.allowedTools ?? []).filter(
      (name): name is string => typeof name === 'string' && name.length > 0,
    );
    if (allowed.length > 0) skillTools[skill.name] = [...allowed];
  }
  const toolCandidates: CapabilityToolCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: CapabilityToolCandidate): void => {
    if (seen.has(candidate.name)) return;
    seen.add(candidate.name);
    toolCandidates.push(candidate);
  };
  for (const name of Object.keys(ALL_TOOLS)) push({ name, available: true });
  for (const tool of deps.flowToolLister?.() ?? []) push({ name: tool.name, available: true });
  const mcpServerStatus: Record<string, CapabilityMcpServerStatus> = {};
  const mcpTools = deps.mcp?.getTools() ?? [];
  for (const info of deps.mcp?.getServerInfos() ?? []) {
    const available = info.enabled && info.status === 'connected';
    const reasonCode = available ? undefined : info.enabled ? 'mcp_disconnected' : 'global_not_enabled';
    const tools = mcpTools
      .filter((tool) => tool.serverName === info.name)
      .map((tool) => tool.qualifiedName);
    mcpServerStatus[info.name] = {
      available,
      ...(reasonCode ? { reasonCode } : {}),
      ...(tools.length > 0 ? { tools } : {}),
    };
    for (const name of tools) {
      push({
        name,
        available,
        mcpServer: info.name,
        ...(reasonCode ? { reasonCode } : {}),
      });
    }
  }
  return { settings, enabledSkillNames, knownSkillNames, skillTools, toolCandidates, mcpServerStatus };
}

export interface BuildEffectiveCapabilityOptions {
  projectId?: string | null;
  conversationKind?: 'work' | 'pet' | null;
  session?: EffectiveCapabilityInput['session'];
  supportsTools?: boolean;
  policyLimitedTools?: readonly string[];
  effectiveKnowledgeBaseIds?: readonly string[];
  knowledgeBaseSources?: Readonly<Record<string, KnowledgeBaseSource>>;
  assistantScopes?: AssistantCapabilityScopeOverrides | null;
  runtime?: CapabilityRuntimeSnapshot;
  /** v7.53：候选清单未列出的工具名按运行时解析器补充（flow:<id> 懒解析等） */
  canResolveTool?: (name: string) => boolean;
}

/** v7.53：构造运行时有效能力输入（全局默认/助手三态/项目收紧/技能/MCP/知识派生同源） */
export function buildEffectiveCapabilityInput(
  deps: CapabilityRuntimeDeps,
  assistant: {
    id?: string | null;
    enabledTools?: readonly string[] | null;
    skillNames?: readonly string[] | null;
    knowledgeBaseIds?: readonly string[] | null;
  },
  options: BuildEffectiveCapabilityOptions = {},
): EffectiveCapabilityInput {
  const snapshot = options.runtime ?? collectCapabilityRuntime(deps);
  const projectScope = options.projectId
    ? snapshot.settings.projectScopes[options.projectId] ?? null
    : null;
  const assistantScopes =
    options.assistantScopes ??
    (assistant.id ? snapshot.settings.assistantScopes[assistant.id] ?? null : null);
  let toolCandidates = snapshot.toolCandidates;
  if (options.canResolveTool) {
    const known = new Set(toolCandidates.map((candidate) => candidate.name));
    const referenced = new Set<string>();
    for (const name of assistant.enabledTools ?? []) referenced.add(name);
    for (const tools of Object.values(snapshot.skillTools)) {
      for (const name of tools) referenced.add(name);
    }
    for (const name of snapshot.settings.globalDefaults.toolNames) referenced.add(name);
    for (const server of snapshot.settings.globalDefaults.mcpServerNames) {
      for (const name of snapshot.mcpServerStatus[server]?.tools ?? []) referenced.add(name);
    }
    const extra: CapabilityToolCandidate[] = [];
    for (const name of referenced) {
      if (known.has(name)) continue;
      if (options.canResolveTool(name)) extra.push({ name, available: true });
    }
    if (extra.length > 0) toolCandidates = [...toolCandidates, ...extra];
  }
  return {
    assistant: {
      enabledTools: assistant.enabledTools ?? [],
      skillNames: assistant.skillNames ?? [],
      knowledgeBaseIds: assistant.knowledgeBaseIds ?? [],
    },
    assistantScopes,
    globalDefaults: snapshot.settings.globalDefaults,
    enabledSkillNames: snapshot.enabledSkillNames,
    knownSkillNames: snapshot.knownSkillNames,
    skillTools: snapshot.skillTools,
    toolCandidates,
    mcpServerStatus: snapshot.mcpServerStatus,
    projectScope,
    effectiveKnowledgeBaseIds: options.effectiveKnowledgeBaseIds ?? assistant.knowledgeBaseIds ?? [],
    knowledgeBaseSources: options.knowledgeBaseSources,
    session: options.session ?? (options.conversationKind === 'pet' ? 'pet' : 'chat'),
    supportsTools: options.supportsTools,
    policyLimitedTools: options.policyLimitedTools,
  };
}

/** v7.53：运行时有效能力视图（与 Web 摘要/任务快照共用 shared 解析） */
export function buildRuntimeEffectiveCapability(
  deps: CapabilityRuntimeDeps,
  assistant: {
    id?: string | null;
    enabledTools?: readonly string[] | null;
    skillNames?: readonly string[] | null;
    knowledgeBaseIds?: readonly string[] | null;
  },
  options: BuildEffectiveCapabilityOptions = {},
): EffectiveCapabilityView {
  return resolveEffectiveCapabilityView(buildEffectiveCapabilityInput(deps, assistant, options));
}
