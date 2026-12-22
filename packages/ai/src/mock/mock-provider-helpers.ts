import type { ChatChunk, ChatMessage, ToolCall } from '../types';

/** mock 向量维度：64 维多热编码，共享 token 的文本相似度高，足以驱动真实 top-k 检索 */
export const EMBED_DIMENSION = 64;
export const STREAM_CHUNK_DELAY_MS = 60;
/** 用户消息命中该词时输出长回复（约 3 秒流式），供 E2E「中途停止」场景操作 */
export const LONG_ANSWER_TRIGGER = /长回答|详细说说/;
/** 命中时 mock 模型发起 current_time 工具调用，用于工具链路测试 */
export const TIME_TOOL_TRIGGER = /现在.*(时间|几点)|今天.*(几号|日期)|current time/i;

function hashToken(token: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return Math.abs(hash);
}

/** 中文按 2-gram、其余按单词切词，保证中文文本也有稳定 token */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const normalized = text.toLowerCase();
  const words = normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const nextWord = words[i + 1];
    if (/^[\u4e00-\u9fff]$/.test(word) && nextWord && /^[\u4e00-\u9fff]$/.test(nextWord)) {
      tokens.push(word + nextWord);
      i += 1;
    } else {
      tokens.push(word);
    }
  }
  return tokens;
}

export function embedText(text: string): number[] {
  const vector = new Array<number>(EMBED_DIMENSION).fill(0);
  for (const token of tokenize(text)) {
    const slot = hashToken(token) % EMBED_DIMENSION;
    vector[slot] = (vector[slot] ?? 0) + 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm > 0 ? vector.map((value) => value / norm) : vector;
}

export function extractReference(systemContent: string): string | null {
  const marker = '【参考资料】';
  const index = systemContent.indexOf(marker);
  if (index === -1) return null;
  const block = systemContent.slice(index + marker.length).trim();
  if (!block) return null;
  // 取第一段有效内容（去掉来源行），作为“依据”回显
  const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => !line.startsWith('来源') && !line.startsWith('[')) ?? lines[0] ?? null;
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function splitChunks(text: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += 6) {
    chunks.push(text.slice(i, i + 6));
  }
  return chunks;
}

export function hasTool(params: { tools?: { function: { name: string } }[] }, name: string): boolean {
  return Boolean(params.tools?.some((tool) => tool.function.name === name));
}

export function countImages(content: ChatMessage['content']): number {
  return Array.isArray(content)
    ? content.filter((part) => part.type === 'image_url').length
    : 0;
}

export function toolCallChunk(call: ToolCall): ChatChunk {
  return { delta: '', toolCalls: [call], finishReason: 'tool_calls' };
}
