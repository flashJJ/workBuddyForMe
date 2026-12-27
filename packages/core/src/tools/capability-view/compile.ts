import { createHash } from 'node:crypto';
import { canonicalJson } from '@wbfm/shared/schemas';
import {
  describeCapabilityReason,
  normalizeCapabilityNames,
  resolveEffectiveCapabilityView,
  type CapabilityReasonCode,
  type EffectiveCapabilityItem,
  type EffectiveCapabilityView,
} from '@wbfm/shared/capability-scope';
import { WBFM_OPS_TOOL_NAMES } from '../../ops/names';
import {
  CHAT_MEMORY_TOOLS,
  CHAT_PET_TOOLS,
  TASK_COMPUTER_BUILTIN_TOOLS,
  type AssistantCapabilityConfig,
  type BlockedCapabilityTool,
  type CapabilitySession,
  type CapabilityToolEntry,
  type CapabilityToolOrigin,
  type CompileCapabilityViewInput,
  type SessionCapabilityView,
} from './model';

function normalizeAssistant(
  assistant: AssistantCapabilityConfig | null | undefined,
): AssistantCapabilityConfig | null {
  if (!assistant) return null;
  return {
    id: assistant.id ?? null,
    enabledTools: normalizeCapabilityNames(assistant.enabledTools ?? []),
    memoryEnabled: Boolean(assistant.memoryEnabled),
    knowledgeBaseIds: normalizeCapabilityNames(assistant.knowledgeBaseIds ?? []),
    skillNames: normalizeCapabilityNames(assistant.skillNames ?? []),
    modelId: assistant.modelId ?? null,
    fallbackModelIds: normalizeCapabilityNames(assistant.fallbackModelIds ?? []),
    ...(assistant.scopes ? { scopes: assistant.scopes } : {}),
  };
}

/** 有效能力项 → 工具来源/说明（保持 v7.36-22 既有助手/会话/隐式来源文案） */
function originOf(item: EffectiveCapabilityItem | undefined): CapabilityToolOrigin {
  if (!item) return 'assistant';
  if (item.sources.includes('derived')) return 'derived';
  if (item.sources.includes('assistant')) return 'assistant';
  if (item.sources.includes('skill')) return 'skill';
  if (item.sources.includes('global')) return 'global';
  return 'assistant';
}

function reasonOfOrigin(origin: CapabilityToolOrigin): string {
  switch (origin) {
    case 'derived':
      return 'knowledge:derived';
    case 'skill':
      return 'skill:allowedTools';
    case 'global':
      return 'global:default';
    default:
      return 'assistant:enabledTools';
  }
}

/** 编译会话能力视图（纯函数，确定性输出；v7.53 起内部委托 shared 有效能力视图） */
export function compileSessionCapabilityView(input: CompileCapabilityViewInput): SessionCapabilityView {
  const assistant = normalizeAssistant(input.assistant);
  const supportsTools = input.supportsTools !== false;
  const effectiveBase =
    input.effectiveCapability ??
    resolveEffectiveCapabilityView({
      assistant,
      assistantScopes: assistant?.scopes ?? input.assistantScopes,
      globalDefaults: input.globalDefaults,
      enabledSkillNames: input.enabledSkillNames,
      knownSkillNames: input.knownSkillNames,
      skillTools: input.skillTools,
      toolCandidates: input.toolCandidates,
      mcpServerStatus: input.mcpServerStatus,
      projectScope: input.projectScope,
      effectiveKnowledgeBaseIds:
        input.effectiveKnowledgeBaseIds ?? assistant?.knowledgeBaseIds ?? null,
      knowledgeBaseSources: input.knowledgeBaseSources,
      assistantKnowledgeScope: input.assistantKnowledgeScope,
      session: input.session,
      supportsTools,
      policyLimitedTools: input.policyLimitedTools,
    });
  // 会议只认会议授权工具，不继承助手/全局能力视图
  const effective: EffectiveCapabilityView =
    input.session === 'meeting'
      ? resolveEffectiveCapabilityView({
          assistant: null,
          session: 'meeting',
          supportsTools,
          effectiveKnowledgeBaseIds: [],
          policyLimitedTools: input.policyLimitedTools,
        })
      : effectiveBase;

  const entries: CapabilityToolEntry[] = [];
  const deniedTools: string[] = [];
  const blockedTools: BlockedCapabilityTool[] = [];
  const seen = new Set<string>();
  const blockedSeen = new Set<string>();
  const add = (name: string, origin: CapabilityToolOrigin, reason: string): void => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    entries.push({ name, origin, reason });
  };
  const block = (name: string, reasonCode: CapabilityReasonCode, reason?: string): void => {
    if (!name || seen.has(name) || blockedSeen.has(name)) return;
    blockedSeen.add(name);
    blockedTools.push({ name, reasonCode, reason: reason ?? describeCapabilityReason(reasonCode) });
  };
  const itemByName = new Map<string, EffectiveCapabilityItem>();
  for (const item of effective.tools.items) {
    if (item.kind === 'tool' && !itemByName.has(item.id)) itemByName.set(item.id, item);
  }
  const markBlocked = (): void => {
    for (const item of effective.tools.items) {
      if (item.kind === 'tool' && !item.available) block(item.id, item.reasonCode, item.reason);
    }
  };
  const addConfigured = (names: readonly string[]): void => {
    for (const name of names) {
      const item = itemByName.get(name);
      const origin = originOf(item);
      add(name, origin, reasonOfOrigin(origin));
    }
  };

  if (!supportsTools) {
    markBlocked();
  } else if (input.session === 'chat' && input.runtime?.ops) {
    // v7.56：桌宠指挥模式只读窄工具面（不继承助手工作工具/流程/知识库/记忆/技能）
    if (input.runtime.pet) {
      for (const name of CHAT_PET_TOOLS) add(name, 'implicit', 'pet:performance');
      add('desktop_observe', 'implicit', 'pet:desktop_observe');
    }
    for (const name of WBFM_OPS_TOOL_NAMES) add(name, 'implicit', 'ops:command_mode');
  } else if (input.session === 'chat') {
    const isResolvable = input.isResolvable;
    const configured = effective.tools.available.filter((name) => {
      if (!isResolvable || isResolvable(name)) return true;
      block(name, 'tool_unresolvable');
      return false;
    });
    markBlocked();
    const assistantToolsActive =
      Boolean(assistant) &&
      (configured.length > 0 || (assistant?.enabledTools.length ?? 0) > 0);
    if (assistant && !assistantToolsActive) {
      // 空白名单旧边界：仅记忆助手额外获得只读故事回忆（不注入流程/工作区/桌宠）
      if (assistant.memoryEnabled) add('story_recall', 'implicit', 'memory:story_recall');
    } else if (assistant) {
      addConfigured(configured);
      if (input.includeFlows !== false) {
        for (const name of input.runtime?.flowTools ?? []) add(name, 'implicit', 'flow:published');
      }
      if (seen.has('fetch_webpage')) add('read_fetched', 'implicit', 'fetch_webpage:read_fetched');
      if (assistant.memoryEnabled) {
        add('story_recall', 'implicit', 'memory:story_recall');
        if (input.runtime?.memoryWorkspace) {
          for (const name of CHAT_MEMORY_TOOLS) add(name, 'implicit', 'memory:workspace');
        }
      }
      if (input.runtime?.pet) {
        for (const name of CHAT_PET_TOOLS) add(name, 'implicit', 'pet:performance');
        add('desktop_observe', 'implicit', 'pet:desktop_observe');
      }
    }
  } else if (input.session === 'task') {
    markBlocked();
    addConfigured(effective.tools.available);
    for (const name of TASK_COMPUTER_BUILTIN_TOOLS) add(name, 'session', 'task:computer_builtin');
    for (const tool of input.sessionTools ?? []) add(tool.name, 'session', tool.reason);
  } else if (input.session === 'meeting') {
    // 首批只锁定现状：会议仅用会议上下文显式授权的只读工具，不继承助手白名单
    for (const tool of input.sessionTools ?? []) add(tool.name, 'session', tool.reason);
  } else {
    markBlocked();
    const parent = input.parentAllowedTools ? new Set(input.parentAllowedTools) : null;
    const denied = new Set<string>();
    for (const tool of input.sessionTools ?? []) {
      if (parent && !parent.has(tool.name)) {
        if (!denied.has(tool.name)) {
          denied.add(tool.name);
          deniedTools.push(tool.name);
        }
        continue;
      }
      add(tool.name, 'session', tool.reason);
    }
  }

  const allowedTools = entries.map((entry) => entry.name);
  const chatConfigured =
    input.session === 'chat' &&
    Boolean(assistant) &&
    (effective.tools.available.length > 0 || (assistant?.enabledTools.length ?? 0) > 0);
  // 规范化输入：只取影响有效能力集的字段 + 安全上下文；展示层字段不参与
  const material = {
    version: 2,
    session: input.session,
    assistantId: assistant?.id ?? null,
    assistantEnabledTools: assistant ? [...assistant.enabledTools] : [],
    memoryEnabled: assistant?.memoryEnabled ?? false,
    assistantKnowledgeBaseIds: assistant ? [...(assistant.knowledgeBaseIds ?? [])] : [],
    assistantSkillNames: assistant ? [...(assistant.skillNames ?? [])] : [],
    modelId: assistant?.modelId ?? null,
    fallbackModelIds: assistant ? [...(assistant.fallbackModelIds ?? [])] : [],
    supportsTools,
    includeFlows: input.session === 'chat' ? input.includeFlows !== false : null,
    flowTools:
      chatConfigured && input.includeFlows !== false ? [...(input.runtime?.flowTools ?? [])] : [],
    memoryWorkspace:
      chatConfigured && Boolean(assistant?.memoryEnabled) && Boolean(input.runtime?.memoryWorkspace),
    pet: chatConfigured && Boolean(input.runtime?.pet),
    ...(input.runtime?.ops ? { ops: true } : {}),
    sessionTools: (input.sessionTools ?? []).map((tool) => tool.name),
    parentAllowedTools: input.parentAllowedTools ? [...input.parentAllowedTools] : null,
    permissionMode: input.permissionMode ?? null,
    policyLimitedTools: [...(input.policyLimitedTools ?? [])],
    effectiveCapability: effective.fingerprintMaterial,
    allowedTools,
  };
  const sourceFingerprint = createHash('sha256').update(canonicalJson(material)).digest('hex');
  return {
    session: input.session,
    assistantId: assistant?.id ?? null,
    allowedTools,
    entries,
    deniedTools,
    sourceFingerprint,
    effectiveCapability: effective,
    blockedTools,
  };
}

/** 模型不支持工具/无可用工具时的空能力视图（可与真实视图同构比较） */
export function emptySessionCapabilityView(session: CapabilitySession): SessionCapabilityView {
  return compileSessionCapabilityView({ session, assistant: null, includeFlows: false });
}
