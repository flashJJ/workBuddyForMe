import type { ChatMessage } from '@wbfm/ai';
import type { Conversation, Message, ProjectSuggestion, ProjectSummary } from '@wbfm/shared/types';

/** v7.43：项目归类 AI 只读建议（不落库、不写归属） */
export const PROJECT_SUGGESTION_MIN_CONFIDENCE = 0.55;
export const PROJECT_SUGGESTION_MAX_PROJECTS = 30;
export const PROJECT_SUGGESTION_MAX_RECENT_MESSAGES = 8;
export const PROJECT_SUGGESTION_MESSAGE_CLIP = 300;
export const PROJECT_SUGGESTION_TOTAL_CHARS_MAX = 1500;
export const PROJECT_SUGGESTION_TITLE_CLIP = 120;
export const PROJECT_SUGGESTION_SUMMARY_CLIP = 600;
export const PROJECT_SUGGESTION_DESCRIPTION_CLIP = 200;
export const PROJECT_SUGGESTION_REASON_CLIP = 200;

export interface ProjectSuggestionInput {
  title: string;
  summary: string;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  projects: Array<{ id: string; name: string; description: string }>;
}

export interface CollectProjectSuggestionParams {
  conversation: Pick<Conversation, 'title' | 'summary'>;
  messages: ReadonlyArray<Pick<Message, 'role' | 'content'>>;
  projects: ReadonlyArray<Pick<ProjectSummary, 'id' | 'name' | 'description' | 'archivedAt'>>;
}

export const PROJECT_SUGGESTION_SYSTEM_PROMPT = [
  '你是项目归类助手。只输出一个 JSON 对象，不要解释、不要代码块。',
  '格式：{"decision":"existing|new|none","projectId":"","name":"","emoji":"","description":"","confidence":0到1,"reason":"简短理由"}',
  '规则：',
  '- 只能从候选项目中选择 existing，且 projectId 必须是候选中的 id；不得编造 projectId；',
  '- 没有合适项目时可返回 new，并给出新项目草稿 name（1-60 字符）/ emoji（可空）/ description（≤200 字符）；',
  '- 信息不足或置信度低返回 none；',
  '- 只做建议，不要声称已移动会话或已创建项目。',
].join('\n');

function clipText(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** 裁剪会话与候选项目上下文；不读取项目约定 / 工作目录 / 知识库 / 附件 / 工具结果 */
export function collectProjectSuggestionInput(
  params: CollectProjectSuggestionParams,
): { input: ProjectSuggestionInput; insufficient: boolean } {
  const title = clipText(params.conversation.title ?? '', PROJECT_SUGGESTION_TITLE_CLIP);
  const summary = clipText(params.conversation.summary ?? '', PROJECT_SUGGESTION_SUMMARY_CLIP);
  const candidates: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const message of params.messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    const text = clipText(
      typeof message.content === 'string' ? message.content : '',
      PROJECT_SUGGESTION_MESSAGE_CLIP,
    );
    if (text) candidates.push({ role: message.role, text });
  }
  const recent = candidates.slice(-PROJECT_SUGGESTION_MAX_RECENT_MESSAGES);
  const kept: typeof recent = [];
  let total = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const item = recent[index]!;
    if (total + item.text.length > PROJECT_SUGGESTION_TOTAL_CHARS_MAX) break;
    kept.unshift(item);
    total += item.text.length;
  }
  const projects = params.projects
    .filter((project) => !project.archivedAt)
    .slice(0, PROJECT_SUGGESTION_MAX_PROJECTS)
    .map((project) => ({
      id: project.id,
      name: clipText(project.name, 60),
      description: clipText(project.description ?? '', PROJECT_SUGGESTION_DESCRIPTION_CLIP),
    }));
  return {
    input: { title, summary, messages: kept, projects },
    insufficient: !title && !summary && kept.length === 0,
  };
}

export function buildProjectSuggestionPrompt(input: ProjectSuggestionInput): ChatMessage[] {
  return [
    { role: 'system', content: PROJECT_SUGGESTION_SYSTEM_PROMPT },
    {
      role: 'user',
      content: JSON.stringify({
        conversation: {
          title: input.title,
          summary: input.summary,
          messages: input.messages,
        },
        projects: input.projects,
      }),
    },
  ];
}

export interface ProjectSuggestionCandidateRef {
  id: string;
  name: string;
}

function noneSuggestion(confidence: number, reason: string): ProjectSuggestion {
  const text = clipText(reason, PROJECT_SUGGESTION_REASON_CLIP);
  return { decision: 'none', confidence, reason: text || '模型未给出理由' };
}

/** 解析模型输出并归一：白名单校验、重名归一、低置信 / 非法输出不产生误导性建议 */
export function parseProjectSuggestion(
  raw: string,
  candidates: ReadonlyArray<ProjectSuggestionCandidateRef>,
): ProjectSuggestion | null {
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
  const confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
  const reason =
    typeof parsed.reason === 'string' ? clipText(parsed.reason, PROJECT_SUGGESTION_REASON_CLIP) : '';
  const reasonText = reason || '模型未给出理由';
  if (parsed.decision === 'none') {
    return { decision: 'none', confidence, reason: reasonText };
  }
  if (parsed.decision === 'existing') {
    const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    const matched = candidates.find((candidate) => candidate.id === projectId);
    if (!matched) return noneSuggestion(confidence, `建议的项目不在候选列表中：${reasonText}`);
    if (confidence < PROJECT_SUGGESTION_MIN_CONFIDENCE) {
      return noneSuggestion(confidence, `置信度不足：${reasonText}`);
    }
    return {
      decision: 'existing',
      projectId: matched.id,
      projectName: matched.name,
      confidence,
      reason: reasonText,
    };
  }
  if (parsed.decision === 'new') {
    const rawName = typeof parsed.name === 'string' ? parsed.name.trim() : '';
    if (!rawName || rawName.length > 60) {
      return noneSuggestion(confidence, `新项目草稿无效：${reasonText}`);
    }
    const matched = candidates.find(
      (candidate) => candidate.name.trim().toLowerCase() === rawName.toLowerCase(),
    );
    if (confidence < PROJECT_SUGGESTION_MIN_CONFIDENCE) {
      return noneSuggestion(confidence, `置信度不足：${reasonText}`);
    }
    if (matched) {
      return {
        decision: 'existing',
        projectId: matched.id,
        projectName: matched.name,
        confidence,
        reason: reasonText,
      };
    }
    const emojiRaw = typeof parsed.emoji === 'string' ? parsed.emoji.trim() : '';
    const description =
      typeof parsed.description === 'string'
        ? clipText(parsed.description, PROJECT_SUGGESTION_DESCRIPTION_CLIP)
        : '';
    return {
      decision: 'new',
      draft: {
        name: rawName,
        emoji: emojiRaw ? emojiRaw.slice(0, 16) : null,
        description,
      },
      confidence,
      reason: reasonText,
    };
  }
  return null;
}
