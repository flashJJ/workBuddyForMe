import type { ChatMessage } from '@wbfm/ai';
import type { Conversation, Message, ProjectSuggestion, ProjectSummary } from '@wbfm/shared/types';
import {
  parseProjectSuggestion,
  type ProjectSuggestionCandidateRef,
} from './project-suggestion';

/** v7.47：未分组会话批量只读建议（最多 8 条；更严格裁剪以控制单次提示规模） */
export const PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS = 8;
export const PROJECT_BATCH_SUGGESTION_TITLE_CLIP = 100;
export const PROJECT_BATCH_SUGGESTION_SUMMARY_CLIP = 240;
export const PROJECT_BATCH_SUGGESTION_MESSAGE_COUNT = 3;
export const PROJECT_BATCH_SUGGESTION_MESSAGE_CLIP = 160;
export const PROJECT_BATCH_SUGGESTION_TOTAL_CHARS_MAX = 480;
export const PROJECT_BATCH_SUGGESTION_DESCRIPTION_CLIP = 200;
export const PROJECT_BATCH_SUGGESTION_MAX_PROJECTS = 30;

export interface ProjectBatchConversationInput {
  conversationId: string;
  title: string;
  summary: string;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
}

export interface ProjectBatchSuggestionInput {
  conversations: ProjectBatchConversationInput[];
  projects: Array<{ id: string; name: string; description: string }>;
}

export interface CollectProjectBatchSuggestionParams {
  conversations: ReadonlyArray<{
    conversation: Pick<Conversation, 'id' | 'title' | 'summary'>;
    messages: ReadonlyArray<Pick<Message, 'role' | 'content'>>;
  }>;
  projects: ReadonlyArray<Pick<ProjectSummary, 'id' | 'name' | 'description' | 'archivedAt'>>;
}

export const PROJECT_BATCH_SUGGESTION_SYSTEM_PROMPT = [
  '你是项目归类助手。只输出一个 JSON 对象，不要解释、不要代码块。',
  '格式：{"suggestions":[{"conversationId":"","decision":"existing|new|none","projectId":"","name":"","emoji":"","description":"","confidence":0到1,"reason":"简短理由"}]}',
  '规则：',
  '- 每个会话最多给出一条建议，conversationId 必须来自输入 conversations；',
  '- 只能从候选 projects 中选择 existing，且 projectId 必须是候选中的 id；不得编造 projectId；',
  '- 没有合适项目时可返回 new，并给出新项目草稿 name（1-60 字符）/ emoji（可空）/ description（≤200 字符）；',
  '- 信息不足或置信度低返回 none；',
  '- 只做建议，不要声称已移动会话或已创建项目。',
].join('\n');

function clipText(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function pickMessages(
  messages: ReadonlyArray<Pick<Message, 'role' | 'content'>>,
): Array<{ role: 'user' | 'assistant'; text: string }> {
  const candidates: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    const text = clipText(
      typeof message.content === 'string' ? message.content : '',
      PROJECT_BATCH_SUGGESTION_MESSAGE_CLIP,
    );
    if (text) candidates.push({ role: message.role, text });
  }
  const recent = candidates.slice(-PROJECT_BATCH_SUGGESTION_MESSAGE_COUNT);
  const kept: typeof recent = [];
  let total = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const item = recent[index]!;
    if (total + item.text.length > PROJECT_BATCH_SUGGESTION_TOTAL_CHARS_MAX) break;
    kept.unshift(item);
    total += item.text.length;
  }
  return kept;
}

/** 裁剪会话与候选项目上下文；不读取项目约定 / 工作目录 / 知识库 / 附件 / 工具结果 */
export function collectProjectBatchSuggestionInput(
  params: CollectProjectBatchSuggestionParams,
): { input: ProjectBatchSuggestionInput; eligibleIds: string[]; insufficientIds: string[] } {
  const conversations: ProjectBatchConversationInput[] = [];
  const eligibleIds: string[] = [];
  const insufficientIds: string[] = [];
  for (const item of params.conversations.slice(0, PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS)) {
    const conversationId = item.conversation.id;
    const title = clipText(item.conversation.title ?? '', PROJECT_BATCH_SUGGESTION_TITLE_CLIP);
    const summary = clipText(item.conversation.summary ?? '', PROJECT_BATCH_SUGGESTION_SUMMARY_CLIP);
    const messages = pickMessages(item.messages);
    if (!title && !summary && messages.length === 0) {
      insufficientIds.push(conversationId);
      continue;
    }
    eligibleIds.push(conversationId);
    conversations.push({ conversationId, title, summary, messages });
  }
  const projects = params.projects
    .filter((project) => !project.archivedAt)
    .slice(0, PROJECT_BATCH_SUGGESTION_MAX_PROJECTS)
    .map((project) => ({
      id: project.id,
      name: clipText(project.name, 60),
      description: clipText(project.description ?? '', PROJECT_BATCH_SUGGESTION_DESCRIPTION_CLIP),
    }));
  return { input: { conversations, projects }, eligibleIds, insufficientIds };
}

export function buildProjectBatchSuggestionPrompt(input: ProjectBatchSuggestionInput): ChatMessage[] {
  return [
    { role: 'system', content: PROJECT_BATCH_SUGGESTION_SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify(input) },
  ];
}

/**
 * 解析模型输出：suggestions 必须为数组；按 conversationId 白名单去重并复用单会话解析，
 * 格式非法 / 非对象 / 非数组返回 null（服务层映射为 503）。
 */
export function parseProjectBatchSuggestion(
  raw: string,
  candidates: ReadonlyArray<ProjectSuggestionCandidateRef>,
  eligibleIds: ReadonlyArray<string>,
): Map<string, ProjectSuggestion> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    parsed = value as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!Array.isArray(parsed.suggestions)) return null;
  const allowed = new Set(eligibleIds);
  const result = new Map<string, ProjectSuggestion>();
  for (const item of parsed.suggestions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rawId = (item as Record<string, unknown>).conversationId;
    const conversationId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!allowed.has(conversationId) || result.has(conversationId)) continue;
    const suggestion = parseProjectSuggestion(JSON.stringify(item), candidates);
    if (suggestion) result.set(conversationId, suggestion);
  }
  return result;
}
