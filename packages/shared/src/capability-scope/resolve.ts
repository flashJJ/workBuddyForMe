/** v7.53：有效能力视图纯解析（从 capability-scope/index 拆出守行数门禁） */
import {
  describeCapabilityReason,
  normalizeCapabilityNames,
  resolveCapabilityScopeMode,
  resolveEffectiveSkillScope,
  type CapabilityMcpServerStatus,
  type CapabilityReasonCode,
  type CapabilityScopeMode,
  type CapabilitySource,
  type CapabilityToolCandidate,
  type EffectiveCapabilityInput,
  type EffectiveCapabilityItem,
  type EffectiveCapabilityView,
  type EffectiveKnowledgeScopeMode,
  type EffectiveKnowledgeSource,
} from './types';
function mcpServerOfTool(name: string): string | null {
  const match = /^mcp:([^:]+)(?::|$)/.exec(name);
  return match ? match[1]! : null;
}

/** 有效能力视图（能力作用域 × 全局默认 × 项目收紧 × 会话/策略 → 逐项来源/状态/原因） */
export function resolveEffectiveCapabilityView(input: EffectiveCapabilityInput): EffectiveCapabilityView {
  const skillView = resolveEffectiveSkillScope(input);
  const assistant = input.assistant ?? null;
  const assistantTools = normalizeCapabilityNames(assistant?.enabledTools ?? []);
  const globalDefaultTools = normalizeCapabilityNames(input.globalDefaults?.toolNames ?? []);
  const defaultMcpServers = normalizeCapabilityNames(input.globalDefaults?.mcpServerNames ?? []);
  const mcpStatus = input.mcpServerStatus ?? null;
  const allowedProjectTools = normalizeCapabilityNames(input.projectScope?.allowedTools ?? []);
  const projectLimited = allowedProjectTools.length > 0;
  const policyLimited = new Set(normalizeCapabilityNames(input.policyLimitedTools ?? []));
  const candidateMap = new Map<string, CapabilityToolCandidate>();
  for (const candidate of input.toolCandidates ?? []) {
    if (candidate?.name) candidateMap.set(candidate.name, candidate);
  }

  const effectiveKnowledgeBaseIds = normalizeCapabilityNames(
    input.effectiveKnowledgeBaseIds ??
      (input.globalDefaults?.knowledgeBaseIds ?? []).concat(assistant?.knowledgeBaseIds ?? []),
  );
  const knowledgeMode: EffectiveKnowledgeScopeMode =
    input.assistantKnowledgeScope ??
    resolveCapabilityScopeMode(assistant?.knowledgeBaseIds ?? [], undefined, 'inherit');

  // 技能预绑定工具：只有有效技能才并入
  const skillToolNames = normalizeCapabilityNames(
    skillView.available.flatMap((name) => input.skillTools?.[name] ?? []),
  );
  const assistantToolsMode = input.assistantScopes?.tools;
  let toolMode: CapabilityScopeMode =
    assistantToolsMode ?? (assistantTools.length > 0 ? 'selected' : 'none');
  // 兼容：未显式给 tools 作用域时，空白名单 + 技能预绑定工具仍视为能力包授予（v2.4 语义）
  if (!assistantToolsMode && toolMode === 'none' && skillToolNames.length > 0) toolMode = 'selected';

  const candidates = new Map<string, CapabilitySource[]>();
  const addTool = (name: string, source: CapabilitySource): void => {
    const list = candidates.get(name) ?? [];
    if (!list.includes(source)) list.push(source);
    candidates.set(name, list);
  };
  const infoBlocked = new Map<
    string,
    { sources: CapabilitySource[]; reasonCode: CapabilityReasonCode }
  >();
  const blockInfo = (name: string, source: CapabilitySource, reasonCode: CapabilityReasonCode): void => {
    const current = infoBlocked.get(name) ?? { sources: [], reasonCode };
    if (!current.sources.includes(source)) current.sources.push(source);
    current.reasonCode = reasonCode;
    infoBlocked.set(name, current);
  };

  const mcpToolsOfServer = (server: string): string[] => {
    const fromStatus = normalizeCapabilityNames(mcpStatus?.[server]?.tools ?? []);
    if (fromStatus.length > 0) return fromStatus;
    return [...candidateMap.values()]
      .filter((c) => c.mcpServer === server || mcpServerOfTool(c.name) === server)
      .map((c) => c.name);
  };

  if (toolMode === 'none') {
    for (const name of assistantTools) blockInfo(name, 'assistant', 'assistant_disabled');
    for (const name of globalDefaultTools) blockInfo(name, 'global', 'assistant_disabled');
  } else if (toolMode === 'inherit') {
    for (const name of globalDefaultTools) addTool(name, 'global');
    for (const server of defaultMcpServers) {
      const status = mcpStatus?.[server];
      if (status && !status.available) {
        blockInfo(`mcp:${server}`, 'global', status.reasonCode ?? 'mcp_disconnected');
      } else if (!status && mcpStatus) {
        blockInfo(`mcp:${server}`, 'global', 'tool_unresolvable');
      }
      for (const name of mcpToolsOfServer(server)) addTool(name, 'global');
    }
    for (const name of skillToolNames) addTool(name, 'skill');
  } else {
    for (const name of assistantTools) addTool(name, 'assistant');
    for (const name of skillToolNames) addTool(name, 'skill');
    for (const name of globalDefaultTools) {
      if (!candidates.has(name)) blockInfo(name, 'global', 'assistant_not_selected');
    }
  }

  const session = input.session ?? 'chat';
  const kbCount = effectiveKnowledgeBaseIds.length;
  const derived: string[] = [];
  if (session !== 'meeting' && session !== 'pet') {
    if (toolMode === 'none') {
      if (kbCount > 0 && !candidates.has('knowledge_search') && !infoBlocked.has('knowledge_search')) {
        blockInfo('knowledge_search', 'derived', 'assistant_disabled');
      }
    } else if (kbCount > 0) {
      if (!candidates.has('knowledge_search')) {
        addTool('knowledge_search', 'derived');
        derived.push('knowledge_search');
      }
    }
  }

  const evaluateTool = (name: string): CapabilityReasonCode => {
    if (input.supportsTools === false) return 'model_no_tools';
    if (policyLimited.has(name)) return 'policy_limited';
    if (projectLimited && !allowedProjectTools.includes(name)) return 'project_excluded';
    if (name === 'knowledge_search' && kbCount === 0) return 'knowledge_empty';
    const server = mcpServerOfTool(name);
    if (server) {
      const status = mcpStatus?.[server];
      if (status && !status.available) return status.reasonCode ?? 'mcp_disconnected';
    }
    if (input.toolCandidates) {
      const candidate = candidateMap.get(name);
      if (!candidate) return 'tool_unresolvable';
      if (!candidate.available) return candidate.reasonCode ?? 'tool_unresolvable';
    }
    return 'available';
  };

  const toolItems: EffectiveCapabilityItem[] = [];
  const availableTools: string[] = [];
  const seen = new Set<string>();
  for (const [name, sources] of candidates) {
    seen.add(name);
    const reasonCode = evaluateTool(name);
    const ok = reasonCode === 'available';
    if (ok) availableTools.push(name);
    toolItems.push({
      kind: 'tool',
      id: name,
      available: ok,
      sources,
      reasonCode,
      reason: describeCapabilityReason(reasonCode),
    });
  }
  for (const [name, blocked] of infoBlocked) {
    if (seen.has(name)) continue;
    const reasonCode: CapabilityReasonCode =
      input.supportsTools === false ? 'model_no_tools' : blocked.reasonCode;
    toolItems.push({
      kind: 'tool',
      id: name,
      available: false,
      sources: blocked.sources,
      reasonCode,
      reason: describeCapabilityReason(reasonCode),
    });
  }

  const globalKbSet = new Set(normalizeCapabilityNames(input.globalDefaults?.knowledgeBaseIds ?? []));
  const knowledgeItems: EffectiveCapabilityItem[] = effectiveKnowledgeBaseIds.map((id) => {
    const source: EffectiveKnowledgeSource =
      input.knowledgeBaseSources?.[id] ?? (globalKbSet.has(id) ? 'global' : 'assistant');
    return {
      kind: 'knowledge_base',
      id,
      available: true,
      sources: [source],
      reasonCode: 'available',
      reason: describeCapabilityReason('available'),
    };
  });

  return {
    skills: skillView,
    tools: { mode: toolMode, available: availableTools, items: toolItems, derived },
    knowledgeBases: { mode: knowledgeMode, available: [...effectiveKnowledgeBaseIds], items: knowledgeItems },
    fingerprintMaterial: {
      skillScope: skillView.mode,
      toolScope: toolMode,
      knowledgeScope: knowledgeMode,
      effectiveSkills: [...skillView.available],
      effectiveTools: [...availableTools],
      effectiveKnowledgeBases: [...effectiveKnowledgeBaseIds],
      derivedTools: [...derived],
      blockedTools: toolItems
        .filter((item) => !item.available && item.kind === 'tool')
        .map((item) => ({ name: item.id, reasonCode: item.reasonCode })),
    },
  };
}
