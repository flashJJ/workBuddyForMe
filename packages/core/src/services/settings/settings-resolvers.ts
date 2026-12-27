import {
  CONTEXT_MESSAGES_MAX,
  CONTEXT_MESSAGES_MIN,
  DEFAULT_CONTEXT_MESSAGES,
  MEMORY_EVENT_RETENTION_DAYS,
  MEMORY_EVENT_RETENTION_DEFAULT_DAYS,
  SCHEMA_LIMITS,
} from '@wbfm/shared/constants';
import type {
  AssistantCapabilityScopeOverrides,
  CapabilityScopeMode,
  ProjectCapabilityScopeRule,
} from '@wbfm/shared/capability-scope';

/** 服务端钳制上下文条数：settings_kv 可被手改/旧值污染，越界一律回落默认 */
export function resolveContextMessageCount(value: number | undefined | null): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= CONTEXT_MESSAGES_MIN &&
    value <= CONTEXT_MESSAGES_MAX
    ? value
    : DEFAULT_CONTEXT_MESSAGES;
}

/** v2.28：审计保留期只接受 30/90/180/0（永久），其余回落默认 90 天 */
export function resolveMemoryEventRetentionDays(value: number | undefined | null): number {
  return typeof value === 'number' &&
    (MEMORY_EVENT_RETENTION_DAYS as readonly number[]).includes(value)
    ? value
    : MEMORY_EVENT_RETENTION_DEFAULT_DAYS;
}

/** v7.52：全局默认知识库读时钳制：非数组回落空集合；去空白、去重、最多 20 条（缺失引用由解析层过滤） */
export function resolveGlobalDefaultKnowledgeBaseIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= SCHEMA_LIMITS.GLOBAL_DEFAULT_KNOWLEDGE_BASES) break;
  }
  return ids;
}

/** v7.53：全局默认能力名称列表读时钳制：非数组→[]；trim、去空、去重、上限 */
export function resolveGlobalDefaultNames(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (!name || out.includes(name)) continue;
    out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

const SCOPE_MODE_SET = new Set<string>(['inherit', 'selected', 'none']);

function sanitizeScopeMode(value: unknown): CapabilityScopeMode | undefined {
  return typeof value === 'string' && SCOPE_MODE_SET.has(value)
    ? (value as CapabilityScopeMode)
    : undefined;
}

/** v7.53：助手能力作用域三态覆盖读时钳制（丢弃非法字段与空条目，条数封顶） */
export function resolveAssistantCapabilityScopes(
  value: unknown,
): Record<string, AssistantCapabilityScopeOverrides> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, AssistantCapabilityScopeOverrides> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= SCHEMA_LIMITS.CAPABILITY_SCOPE_RECORDS) break;
    const id = key.trim();
    if (!id || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const source = raw as Record<string, unknown>;
    const entry: AssistantCapabilityScopeOverrides = {};
    for (const field of ['knowledge', 'skills', 'tools'] as const) {
      const mode = sanitizeScopeMode(source[field]);
      if (mode) entry[field] = mode;
    }
    if (Object.keys(entry).length > 0) out[id] = entry;
  }
  return out;
}

/** v7.53：项目能力收紧规则读时钳制（只保留白名单数组字段；空数组=不收紧） */
export function resolveProjectCapabilityScopes(
  value: unknown,
): Record<string, ProjectCapabilityScopeRule> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, ProjectCapabilityScopeRule> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= SCHEMA_LIMITS.CAPABILITY_SCOPE_RECORDS) break;
    const id = key.trim();
    if (!id || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const source = raw as Record<string, unknown>;
    const entry: ProjectCapabilityScopeRule = {};
    if (Array.isArray(source.allowedTools)) {
      entry.allowedTools = resolveGlobalDefaultNames(
        source.allowedTools,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS,
      );
    }
    if (Array.isArray(source.allowedSkills)) {
      entry.allowedSkills = resolveGlobalDefaultNames(
        source.allowedSkills,
        SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS,
      );
    }
    if (Object.keys(entry).length > 0) out[id] = entry;
  }
  return out;
}

export interface CapabilityScopeSettingsShape {
  globalDefaultSkillNames?: string[];
  globalDefaultToolNames?: string[];
  globalDefaultMcpServerNames?: string[];
  assistantCapabilityScopes?: Record<string, AssistantCapabilityScopeOverrides>;
  projectCapabilityScopes?: Record<string, ProjectCapabilityScopeRule>;
}

/** v7.53：一次性钳制能力作用域五个设置字段（get 读时与 update 写前共用） */
export function resolveCapabilityScopeSettings<T extends CapabilityScopeSettingsShape>(settings: T): T {
  settings.globalDefaultSkillNames = resolveGlobalDefaultNames(
    settings.globalDefaultSkillNames,
    SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS,
  );
  settings.globalDefaultToolNames = resolveGlobalDefaultNames(
    settings.globalDefaultToolNames,
    SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS,
  );
  settings.globalDefaultMcpServerNames = resolveGlobalDefaultNames(
    settings.globalDefaultMcpServerNames,
    SCHEMA_LIMITS.GLOBAL_DEFAULT_MCP_SERVERS,
  );
  settings.assistantCapabilityScopes = resolveAssistantCapabilityScopes(
    settings.assistantCapabilityScopes,
  );
  settings.projectCapabilityScopes = resolveProjectCapabilityScopes(settings.projectCapabilityScopes);
  return settings;
}

/** v7.53：写前归一（仅钳制本次 patch 中出现的字段，避免覆盖未提交的现有设置） */
export function clampCapabilityScopePatch<T extends CapabilityScopeSettingsShape>(patch: T): T {
  if (patch.globalDefaultSkillNames !== undefined) {
    patch.globalDefaultSkillNames = resolveGlobalDefaultNames(
      patch.globalDefaultSkillNames,
      SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS,
    );
  }
  if (patch.globalDefaultToolNames !== undefined) {
    patch.globalDefaultToolNames = resolveGlobalDefaultNames(
      patch.globalDefaultToolNames,
      SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS,
    );
  }
  if (patch.globalDefaultMcpServerNames !== undefined) {
    patch.globalDefaultMcpServerNames = resolveGlobalDefaultNames(
      patch.globalDefaultMcpServerNames,
      SCHEMA_LIMITS.GLOBAL_DEFAULT_MCP_SERVERS,
    );
  }
  if (patch.assistantCapabilityScopes !== undefined) {
    patch.assistantCapabilityScopes = resolveAssistantCapabilityScopes(
      patch.assistantCapabilityScopes,
    );
  }
  if (patch.projectCapabilityScopes !== undefined) {
    patch.projectCapabilityScopes = resolveProjectCapabilityScopes(patch.projectCapabilityScopes);
  }
  return patch;
}
