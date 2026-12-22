/** 知识编译写入类型契约与解析辅助（批次 23 从 compile-write-repo.ts 外提，守 260 行预警） */

export type CompileExtractor = 'rule' | 'llm';
export type CompileStatus = 'skipped' | 'queued' | 'running' | 'ready' | 'failed';

export interface CompileMentionInput {
  /** 出现处原句（可回指，禁止生成文本） */
  context: string;
  chunkId: number | null;
  pageNo: number | null;
  paragraphNo: number | null;
}

export interface CompileEntityInput {
  name: string;
  normalizedName: string;
  kind: string;
  aliases: string[];
  /** 最具代表性原句（可为空串，仓储只在旧值为空时补写） */
  description?: string;
  mentions: CompileMentionInput[];
}

export interface CompileSummaryInput {
  tldr: string;
  bullets: string[];
  keyTerms: string[];
  extractor: CompileExtractor;
  modelId?: string | null;
}

/** v2.19 M5：关系边（实体按归一化名引用，写入时解析为实体 id） */
export interface CompileRelationInput {
  fromNormalized: string;
  toNormalized: string;
  relation: string;
  description: string;
  chunkId: number | null;
  pageNo: number | null;
  paragraphNo: number | null;
  confidence: number;
}

export interface CompilationInput {
  knowledgeBaseId: string;
  documentId: string;
  summary: CompileSummaryInput;
  entities: CompileEntityInput[];
  /** 可选：关系边；缺省为空，旧调用方无需改动 */
  relations?: CompileRelationInput[];
}

export interface CompilationResult {
  generation: number;
  entityCount: number;
  mentionCount: number;
  relationCount: number;
}

export interface EntityRow {
  id: string;
  name: string;
  kind: string;
  description: string;
  aliases: string;
}

export function parseStringArray(raw: string): string[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
