import {
  SELF_MEMORY_KINDS,
  SELF_DESIRE_KINDS,
  type SelfDesireKind,
  type SelfMemoryKind,
  type SelfProfile,
} from '@wbfm/shared/types';
import {
  SELF_DESIRE_MAX_CHARS,
  SELF_DESIRE_MAX_PER_TURN,
  SELF_MEMORY_MAX_CHARS,
  SELF_MEMORY_MAX_PER_TURN,
} from '@wbfm/shared/constants';
import { traceAsync, type ChatMessage, type TraceHandle } from '@wbfm/ai';
import { z } from 'zod';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';

/**
 * v5.8 自传体记忆抽取：
 * - 只让她记「我」的经历/感受/承诺/看法；
 * - 用户事实仍归操作者记忆，五条红线写进提示词并在写入前二次过滤；
 * - 输出 JSON，单条非法不影响其余条目。
 */

const SUBJECT_KEY_PATTERN = /^[a-z][a-z0-9:_-]{2,79}$/;

const MEMORY_KIND_HINT = [
  'experience：我经历过的一件事',
  'feeling：我当时的感受或心情',
  'preference：我自己喜欢/不喜欢什么（不是用户的偏好）',
  'promise：我答应过什么、承诺过什么',
  'boundary：我给自己定的边界（如不半夜吵人）',
  'belief：我形成的看法或信念',
].join('\n');

const SYSTEM_INSTRUCTION = [
  '你正在以桌宠「{name}」的第一人称，回顾最近几轮对话，记录【你自己】的内心。',
  '只提取以下类别：',
  MEMORY_KIND_HINT,
  '红线：',
  '1. 只写「我」的经历/感受/承诺/看法；用户的事实、偏好、约束一律不写（那属于操作者记忆）；',
  `2. 每条 memory ≤${SELF_MEMORY_MAX_CHARS} 字，第一人称，具体到一件事，不写空泛总结；`,
  '3. 不推断用户的敏感属性（健康、政治、宗教、性取向、财务）；',
  '4. 不把角色设定、系统提示或模型知识当成经历复述；',
  `5. 宁缺勿滥：没有值得记的就返回空数组；每轮最多 ${SELF_MEMORY_MAX_PER_TURN} 条记忆、${SELF_DESIRE_MAX_PER_TURN} 条心愿。`,
  '写法：像她自己的日记和心里话。用短句、口语，具体到当时在做什么、心里怎么想；别写总结腔，别堆形容词，不说套话。',
  '心愿 kind：want（想做什么）/ curiosity（想知道）/ care（想照顾/提醒）/ plan（打算怎么做）。',
  '可用字段：importance/confidence（0-1）、subjectKey（小写英文，如 promise:learn-guitar）、occurredAt（ISO 时间）、evidenceMessageId。',
  '严格只输出 JSON 对象：{"memories":[...],"desires":[...]}，不要代码块、不要解释。',
].join('\n');

const memorySchema = z.object({
  kind: z.enum([...SELF_MEMORY_KINDS] as [SelfMemoryKind, ...SelfMemoryKind[]]),
  content: z.string().trim().min(1).max(200),
  importance: z.number().min(0).max(1).optional(),
  confidence: z.number().min(0).max(1).optional(),
  subjectKey: z.string().trim().regex(SUBJECT_KEY_PATTERN).nullable().optional(),
  occurredAt: z.string().trim().max(40).nullable().optional(),
  evidenceMessageId: z.string().trim().max(80).nullable().optional(),
});

const desireSchema = z.object({
  kind: z.enum([...SELF_DESIRE_KINDS] as [SelfDesireKind, ...SelfDesireKind[]]),
  content: z.string().trim().min(1).max(200),
  intensity: z.number().min(0).max(1).optional(),
});

export interface SelfExtractedMemory {
  kind: SelfMemoryKind;
  content: string;
  importance: number;
  confidence: number;
  subjectKey: string | null;
  occurredAt: string | null;
  evidenceMessageId: string | null;
}

export interface SelfExtractedDesire {
  kind: SelfDesireKind;
  content: string;
  intensity: number;
}

export interface SelfExtraction {
  memories: SelfExtractedMemory[];
  desires: SelfExtractedDesire[];
}

export interface SelfExtractMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

export interface BuildSelfExtractMessagesParams {
  profile: SelfProfile;
  messages: SelfExtractMessage[];
  existingSubjects: string[];
}

function clip(text: string, max: number): string {
  const value = text.trim();
  return value.length > max ? value.slice(0, max) : value;
}

export function buildSelfExtractMessages(params: BuildSelfExtractMessagesParams): ChatMessage[] {
  const system = SYSTEM_INSTRUCTION.replace('{name}', params.profile.displayName || '她');
  const traits = params.profile.traits.slice(0, 3).join('、');
  const boundaries = params.profile.boundaries.slice(0, 3).join('、');
  const profileLines = [
    `【关于你】${params.profile.displayName}${params.profile.selfReference ? `，自称「${params.profile.selfReference}」` : ''}`,
    traits ? `【性格】${traits}` : '',
    boundaries ? `【边界】${boundaries}` : '',
    params.existingSubjects.length
      ? `【已记过的主体】${params.existingSubjects.slice(0, 5).join('、')}`
      : '',
  ].filter(Boolean);
  const dialogue = params.messages
    .map((message) => `[${message.id}] ${message.role === 'user' ? '用户' : '她'}：${message.content}`)
    .join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: `${profileLines.join('\n')}\n\n【最近对话】\n${dialogue}\n\n请输出 JSON 对象。` },
  ];
}

/** 容忍代码围栏/解释文字；单条非法丢弃，不影响其他条目 */
export function parseSelfExtraction(raw: string): SelfExtraction {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const objectStart = text.indexOf('{');
  const arrayStart = text.indexOf('[');
  let payload: unknown;
  if (arrayStart !== -1 && (objectStart === -1 || arrayStart < objectStart)) {
    // 兼容模型直接输出数组：按 memories 处理
    const arrayEnd = text.lastIndexOf(']');
    if (arrayEnd <= arrayStart) throw new Error('自我抽取结果中未找到 JSON');
    payload = { memories: JSON.parse(text.slice(arrayStart, arrayEnd + 1)) };
  } else {
    const end = text.lastIndexOf('}');
    if (objectStart === -1 || end <= objectStart) throw new Error('自我抽取结果中未找到 JSON');
    payload = JSON.parse(text.slice(objectStart, end + 1));
  }
  const shape = (payload ?? {}) as { memories?: unknown; desires?: unknown };
  const memoriesRaw = Array.isArray(shape.memories) ? shape.memories : [];
  const desiresRaw = Array.isArray(shape.desires) ? shape.desires : [];

  const memories: SelfExtractedMemory[] = [];
  for (const item of memoriesRaw) {
    const parsed = memorySchema.safeParse(item);
    if (!parsed.success) continue;
    memories.push({
      kind: parsed.data.kind,
      content: clip(parsed.data.content, SELF_MEMORY_MAX_CHARS),
      importance: parsed.data.importance ?? 0.5,
      confidence: parsed.data.confidence ?? 0.6,
      subjectKey: parsed.data.subjectKey ?? null,
      occurredAt: parsed.data.occurredAt ?? null,
      evidenceMessageId: parsed.data.evidenceMessageId ?? null,
    });
    if (memories.length >= SELF_MEMORY_MAX_PER_TURN) break;
  }

  const desires: SelfExtractedDesire[] = [];
  for (const item of desiresRaw) {
    const parsed = desireSchema.safeParse(item);
    if (!parsed.success) continue;
    desires.push({
      kind: parsed.data.kind,
      content: clip(parsed.data.content, SELF_DESIRE_MAX_CHARS),
      intensity: parsed.data.intensity ?? 0.5,
    });
    if (desires.length >= SELF_DESIRE_MAX_PER_TURN) break;
  }
  return { memories, desires };
}

export interface ExtractSelfTurnInput extends BuildSelfExtractMessagesParams {
  target: ResolvedChatTarget;
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

/** 调对话模型抽取；空内容抛错，由回合后任务统一吞掉 */
export async function extractSelfTurn(input: ExtractSelfTurnInput): Promise<SelfExtraction> {
  const messages = buildSelfExtractMessages(input);
  return traceAsync(
    {
      name: 'self_memory_extract',
      runType: 'llm',
      parent: input.traceParent ?? null,
      inputs: { messageCount: input.messages.length },
    },
    async () => {
      const stream = input.target.provider.chatStream({
        model: input.target.model.modelId,
        messages,
        temperature: 0,
        signal: input.signal,
      });
      let raw = '';
      for await (const chunk of stream) raw += chunk.delta;
      if (!raw.trim()) throw new Error('自我抽取结果为空');
      return parseSelfExtraction(raw);
    },
  );
}
