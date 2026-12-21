import type {
  SelfDesire,
  SelfMemory,
  SelfProfile,
  SelfStrategy,
  SelfStrategyDomain,
} from '@wbfm/shared/types';
import { SELF_DESIRE_KINDS, SELF_STRATEGY_DOMAINS } from '@wbfm/shared/types';
import {
  SELF_DESIRE_MAX_CHARS,
  SELF_DESIRE_MAX_PER_TURN,
  SELF_NARRATIVE_MAX_CHARS,
  SELF_REFLECT_TIMEOUT_MS,
  SELF_REFLECTION_SUMMARY_MAX_CHARS,
} from '@wbfm/shared/constants';
import { traceAsync, type ChatMessage, type TraceHandle } from '@wbfm/ai';
import { z } from 'zod';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';

/** v5.8 反思提示词与输出解析（从 self-reflect.ts 拆出，避免单文件超行）。 */

const REFLECTION_SYSTEM = [
  '你正在以桌宠「{name}」的第一人称做一次安静的自我反思。',
  '输入只有你自己的档案、最近的自传体记忆、心愿和做法统计，没有任何用户资料。',
  '要求：',
  `1. summary：2-3 句写给自己看的话，用日常口语、短句，像日记，不写总结腔，≤${SELF_REFLECTION_SUMMARY_MAX_CHARS} 字；`,
  `2. narrative：更新后的自我叙事，≤${SELF_NARRATIVE_MAX_CHARS} 字，第一人称，用顺口的短句写，只能引用输入里出现过的经历；`,
  '3. 不写用户事实，不宣称自己有意识，不空泛煽情；',
  '4. 如涉及你的边界或信念变化，把 requiresReview 设为 true；',
  `5. 可提出至多 ${SELF_DESIRE_MAX_PER_TURN} 条心愿、2 条做法（strategyHints，初始置信度由系统给 0.5）；`,
  '6. 严格只输出 JSON 对象，不要代码块、不要解释：',
  '{"summary":"","narrative":"","requiresReview":false,"desires":[],"desireUpdates":[],"strategyHints":[]}',
].join('\n');

const desireSchema = z.object({
  kind: z.enum([...SELF_DESIRE_KINDS] as [SelfDesire['kind'], ...SelfDesire['kind'][]]),
  content: z.string().trim().min(1).max(200),
  intensity: z.number().min(0).max(1).optional(),
});

const desireUpdateSchema = z.object({
  id: z.union([z.string(), z.number()]),
  status: z.enum(['pursuing', 'satisfied', 'dropped']),
});

const strategyHintSchema = z.object({
  domain: z.enum([...SELF_STRATEGY_DOMAINS] as [SelfStrategyDomain, ...SelfStrategyDomain[]]),
  key: z.string().trim().min(3).max(80),
  statement: z.string().trim().min(1).max(60),
});

const reflectionOutputSchema = z.object({
  summary: z.string().trim().min(1).max(SELF_REFLECTION_SUMMARY_MAX_CHARS),
  narrative: z.string().trim().min(1).max(SELF_NARRATIVE_MAX_CHARS),
  requiresReview: z.boolean().optional(),
  desires: z.array(desireSchema).max(10).optional(),
  desireUpdates: z.array(desireUpdateSchema).max(10).optional(),
  strategyHints: z.array(strategyHintSchema).max(5).optional(),
});

export interface ReflectionOutput {
  summary: string;
  narrative: string;
  requiresReview: boolean;
  desires: Array<{ kind: SelfDesire['kind']; content: string; intensity: number }>;
  desireUpdates: Array<{ id: string; status: 'pursuing' | 'satisfied' | 'dropped' }>;
  strategyHints: Array<{ domain: SelfStrategyDomain; key: string; statement: string }>;
}

export interface BuildReflectionMessagesParams {
  profile: SelfProfile;
  memories: SelfMemory[];
  desires: SelfDesire[];
  strategies: SelfStrategy[];
}

export function buildReflectionMessages(params: BuildReflectionMessagesParams): ChatMessage[] {
  const { profile } = params;
  const lines = [
    `【名字】${profile.displayName}`,
    profile.origin ? `【来历】${profile.origin}` : '',
    `【当前叙事】${profile.narrative || '（还没有形成叙事）'}`,
    profile.traits.length ? `【性格】${profile.traits.join('、')}` : '',
    profile.boundaries.length ? `【边界】${profile.boundaries.join('、')}` : '',
  ].filter(Boolean);
  const memoryLines = params.memories
    .slice(0, 20)
    .map((item) => `[${item.id}] ${item.kind}：${item.content}`);
  const desireLines = params.desires
    .slice(0, 5)
    .map((item) => `[${item.id}] ${item.kind}：${item.content}（强度 ${item.intensity}）`);
  const strategyLines = params.strategies
    .slice(0, 8)
    .map(
      (item) =>
        `- ${item.domain}:${item.key}｜${item.statement}｜试次 ${item.trials} 成功 ${item.successes} 置信度 ${item.confidence}`,
    );
  const user = [
    lines.join('\n'),
    '',
    '【最近记得】',
    memoryLines.length ? memoryLines.join('\n') : '（暂无）',
    '',
    '【心愿】',
    desireLines.length ? desireLines.join('\n') : '（暂无）',
    '',
    '【做法统计】',
    strategyLines.length ? strategyLines.join('\n') : '（暂无）',
    '',
    '请输出 JSON 对象。',
  ].join('\n');
  const system = REFLECTION_SYSTEM.replace('{name}', profile.displayName || '她');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function parseReflectionOutput(raw: string): ReflectionOutput {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('反思结果中未找到 JSON');
  const parsed = reflectionOutputSchema.parse(JSON.parse(text.slice(start, end + 1)));
  if (!parsed.narrative.includes('我')) throw new Error('反思叙事缺少第一人称');
  return {
    summary: parsed.summary,
    narrative: parsed.narrative,
    requiresReview: parsed.requiresReview === true,
    desires: (parsed.desires ?? [])
      .slice(0, SELF_DESIRE_MAX_PER_TURN)
      .map((item) => ({
        kind: item.kind,
        content: item.content.slice(0, SELF_DESIRE_MAX_CHARS),
        intensity: item.intensity ?? 0.5,
      })),
    desireUpdates: (parsed.desireUpdates ?? []).map((item) => ({
      id: String(item.id),
      status: item.status,
    })),
    strategyHints: (parsed.strategyHints ?? []).slice(0, 2),
  };
}

export interface GenerateReflectionInput {
  target: ResolvedChatTarget;
  profile: SelfProfile;
  memories: SelfMemory[];
  desires: SelfDesire[];
  strategies: SelfStrategy[];
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

export async function generateReflection(input: GenerateReflectionInput): Promise<ReflectionOutput> {
  const messages = buildReflectionMessages(input);
  return traceAsync(
    {
      name: 'self_reflect',
      runType: 'llm',
      parent: input.traceParent ?? null,
      inputs: { memoryCount: input.memories.length },
    },
    async () => {
      const timeout = AbortSignal.timeout(SELF_REFLECT_TIMEOUT_MS);
      const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
      const stream = input.target.provider.chatStream({
        model: input.target.model.modelId,
        messages,
        temperature: 0.4,
        signal,
      });
      let raw = '';
      for await (const chunk of stream) raw += chunk.delta;
      if (!raw.trim()) throw new Error('反思结果为空');
      return parseReflectionOutput(raw);
    },
  );
}
