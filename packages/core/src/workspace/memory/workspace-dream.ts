import {
  createAssistantRepository,
  getMeta,
  setMeta,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  MEMORY_WORKSPACE_DAILY_TOKEN_BUDGET,
  MEMORY_WORKSPACE_DREAM_DAILY_META_KEY,
  MEMORY_WORKSPACE_DREAM_LAST_AT_META_KEY,
  MEMORY_WORKSPACE_DREAM_MAX_INPUT_TOKENS,
  MEMORY_WORKSPACE_DREAM_MAX_OUTPUT_TOKENS,
  MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY,
  MEMORY_WORKSPACE_DREAM_TIMEOUT_MS,
} from '@wbfm/shared/constants';
import type { MemoryDreamSummary } from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import { localDateKey } from '@wbfm/shared/schemas';
import { resolveChatTarget } from '../../chat/context/model-resolver';
import type { ServiceDeps } from '../../services/base/deps';
import { createMemoryService } from '../../memory/memory-service';
import { applyDreamAction, parseDreamActions } from './workspace-dream-actions';
import { createMemoryWorkspaceService } from './workspace-service';
import { isMemoryWorkspaceEnabled } from './workspace-settings';
import { runSelfReflection } from '../../self/reflect/self-reflect';

/** v5.3 dreaming：对照最近对话维护工作区（首版只做 T0 动作）。 */

interface DreamMessageRow {
  role: string;
  content: string;
  created_at: string;
}

let running = false;

export async function runMemoryWorkspaceDream(
  deps: ServiceDeps,
  options: { force?: boolean; now?: Date } = {},
): Promise<MemoryDreamSummary> {
  if (running) throw new ApiError('WORKSPACE_DREAM_BUSY', '工作区整理正在运行');
  if (!isMemoryWorkspaceEnabled(deps)) {
    throw new ApiError('WORKSPACE_DISABLED', '记忆工作区未启用');
  }
  running = true;
  const startedAt = Date.now();
  const now = options.now ?? new Date();
  const workspace = createMemoryWorkspaceService(deps);
  try {
    const budget = readDailyBudget(deps.db, now);
    if (!options.force && budget.tokens >= MEMORY_WORKSPACE_DAILY_TOKEN_BUDGET) {
      return emptySummary(now, startedAt);
    }
    const assistants = createAssistantRepository(deps.db)
      .list()
      .filter((assistant) => assistant.memoryEnabled);
    const summary: MemoryDreamSummary = emptySummary(now, startedAt);
    for (const assistant of assistants) {
      const result = await runForAssistant(deps, workspace, assistant.id, assistant, summary);
      summary.tokens += result.tokens;
    }
    summary.durationMs = Date.now() - startedAt;
    writeDailyBudget(deps.db, now, budget.tokens + summary.tokens);
    setMeta(deps.db, MEMORY_WORKSPACE_DREAM_LAST_AT_META_KEY, now.toISOString());
    setMeta(deps.db, MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY, JSON.stringify(summary));
    // v5.8：自我反思与工作区整理同窗口；独立失败，不改变 dreaming 汇总
    try {
      await runSelfReflection(deps, { now });
    } catch (error) {
      console.warn(
        `[memory] 自我反思跳过：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return summary;
  } finally {
    running = false;
  }
}

async function runForAssistant(
  deps: ServiceDeps,
  workspace: ReturnType<typeof createMemoryWorkspaceService>,
  assistantId: string,
  assistant: Parameters<typeof resolveChatTarget>[1],
  summary: MemoryDreamSummary,
): Promise<{ tokens: number }> {
  const messages = recentMessages(deps.db, assistantId);
  if (messages.length === 0) return { tokens: 0 };
  const tree = workspace.tree(assistantId);
  const dashboard = workspace.read(assistantId, '/memory/global.md')?.content ?? '';
  // v5.4：把现存规则交给整理模型，供其产出规则候选/反驳复核项
  const rules = createMemoryService(deps)
    .list({ kind: 'rule', scope: { assistantId }, limit: 20 })
    .map((memory) => ({
      id: memory.id,
      verificationStatus: memory.verificationStatus,
      content: memory.content,
    }));
  let target;
  try {
    target = resolveChatTarget(deps, assistant);
  } catch (error) {
    console.warn(
      `[memory] 工作区整理跳过 ${assistantId}：${error instanceof Error ? error.message : String(error)}`,
    );
    return { tokens: 0 };
  }
  const prompt = buildDreamPrompt(messages, dashboard, tree, rules);
  const inputTokens = estimateTokens(prompt);
  if (inputTokens > MEMORY_WORKSPACE_DREAM_MAX_INPUT_TOKENS) return { tokens: 0 };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MEMORY_WORKSPACE_DREAM_TIMEOUT_MS);
  let raw = '';
  try {
    const stream = target.provider.chatStream({
      model: target.model.modelId,
      messages: [
        { role: 'system', content: DREAM_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
      signal: controller.signal,
    });
    for await (const chunk of stream) raw += chunk.delta;
  } catch (error) {
    console.warn(
      `[memory] 工作区整理失败 ${assistantId}：${error instanceof Error ? error.message : String(error)}`,
    );
    return { tokens: inputTokens };
  } finally {
    clearTimeout(timer);
  }
  const actions = parseDreamActions(raw);
  const outputTokens = Math.min(
    MEMORY_WORKSPACE_DREAM_MAX_OUTPUT_TOKENS,
    Math.ceil(raw.length / 2),
  );
  for (const action of actions) {
    try {
      await applyDreamAction(workspace, assistantId, action, summary);
    } catch (error) {
      console.warn(
        `[memory] 工作区整理动作失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { tokens: inputTokens + outputTokens };
}

function recentMessages(db: DatabaseInstance, assistantId: string): DreamMessageRow[] {
  try {
    return db
      .prepare(
        `SELECT m.role AS role, m.content AS content, m.created_at AS created_at
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE c.assistant_id = ? AND m.created_at >= ?
         ORDER BY m.created_at DESC LIMIT 20`,
      )
      .all(assistantId, new Date(Date.now() - 7 * 24 * 3600_000).toISOString()) as DreamMessageRow[];
  } catch {
    return [];
  }
}

function buildDreamPrompt(
  messages: DreamMessageRow[],
  dashboard: string,
  tree: Array<{ path: string; title: string }>,
  rules: Array<{ id: string; verificationStatus: string; content: string }> = [],
): string {
  const transcript = messages
    .slice()
    .reverse()
    .map((message) => `${message.role}: ${message.content.slice(0, 500)}`)
    .join('\n');
  const files = tree.map((item) => `- ${item.path} — ${item.title}`).join('\n');
  const ruleLines = rules
    .map((rule) => `- ${rule.id}｜${rule.verificationStatus}｜${rule.content.slice(0, 200)}`)
    .join('\n');
  return [
    '【最近对话】',
    transcript,
    '',
    '【现有工作区】',
    files || '（空）',
    '',
    '【当前仪表盘】',
    dashboard.slice(0, 2000),
    '',
    '【现有规则】',
    ruleLines || '（空）',
    '',
    '请输出 JSON 动作数组。',
  ].join('\n');
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2);
}

function readDailyBudget(db: DatabaseInstance, now: Date): { day: string; tokens: number } {
  const day = localDateKey(now.getTime());
  try {
    const parsed = JSON.parse(getMeta(db, MEMORY_WORKSPACE_DREAM_DAILY_META_KEY) ?? '{}') as {
      day?: string;
      tokens?: number;
    };
    if (parsed.day === day && typeof parsed.tokens === 'number') {
      return { day, tokens: parsed.tokens };
    }
  } catch {
    // 损坏按新的一天处理
  }
  return { day, tokens: 0 };
}

function writeDailyBudget(db: DatabaseInstance, now: Date, tokens: number): void {
  setMeta(
    db,
    MEMORY_WORKSPACE_DREAM_DAILY_META_KEY,
    JSON.stringify({ day: localDateKey(now.getTime()), tokens }),
  );
}

function emptySummary(now: Date, startedAt: number): MemoryDreamSummary {
  return {
    at: now.toISOString(),
    actions: 0,
    pagesWritten: 0,
    pagesMerged: 0,
    linksFixed: 0,
    factsPromoted: 0,
    pendingReviews: 0,
    tokens: 0,
    durationMs: Date.now() - startedAt,
  };
}

const DREAM_SYSTEM_PROMPT = [
  '你是记忆整理助手。阅读最近对话和现有工作区，输出要执行的 JSON 动作数组。',
  '只允许八类动作：',
  '- update_dashboard：重写 /memory/global.md（目标/活跃项目/偏好/关键事实/规则入口/最近变更）',
  '- upsert_page：创建或覆盖主题页/wiki 页',
  '- merge_pages：合并重复页到 targetPath，再归档来源',
  '- fix_links：建立 wiki 链接',
  '- correct_note：按对话证据改写某一页（必须给 evidenceMessageIds 与 confidence 0~1）',
  '- promote_fact：把有证据的稳定事实提升为结构化记忆（必须给 evidenceMessageIds 与 confidence）；' +
    'kind=rule 只用于可复用的步骤/禁忌/失败教训，产出后为未验证规则，等待用户确认',
  '- refute_rule：现有规则与最近对话证据冲突时提出反驳复核（必须给 ruleId、evidenceMessageIds、confidence）；' +
    '反驳不会自动生效，只会进入待复核',
  '- propose_constraint：发现长期稳定偏好或明确禁止时提出硬约束复核（content 必填，subjectKey 可选）；' +
    '确认前不生效，永不自动',
  '规则：最多 10 个动作；不要生成无依据内容；不要删除仪表盘与 wiki 目录；只输出 JSON。',
].join('\n');
