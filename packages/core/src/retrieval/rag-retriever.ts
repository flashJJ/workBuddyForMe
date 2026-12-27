import type { Assistant } from '@wbfm/shared/types';
import { createSettingsRepository } from '@wbfm/database';
import type { RagContext, RagChunk, RagRetriever } from '../chat/base/types';
import { createStaticKnowledgeService } from '../knowledge/extract/static-knowledge-service';
import type { ServiceDeps } from '../services/base/deps';
import { formatContextBlock, toCitations } from './context-formatter';
import { locateTableCellInChunk } from './table';
import {
  createRetrievalService,
  DEFAULT_MAX_CHUNKS,
  DEFAULT_MIN_VEC_SIMILARITY,
  DEFAULT_RETRIEVAL_TOP_K,
  type RetrievalOptions,
  type RetrievedChunk,
} from './retrieval-service';

const SETTINGS_KEY = 'app-settings';

/** 从 app-settings 读取知识检索选项（缺省值与检索层默认一致：混合开启） */
function readRetrievalOptions(deps: ServiceDeps): RetrievalOptions & {
  compileRoutingEnabled: boolean;
} {
  const raw = createSettingsRepository(deps.db).getJson(SETTINGS_KEY, null) as
    | {
        hybridRetrievalEnabled?: boolean;
        retrievalMinSimilarity?: number;
        retrievalMaxChunks?: number;
        compileRoutingEnabled?: boolean;
      }
    | null;
  return {
    hybridEnabled: raw?.hybridRetrievalEnabled !== false,
    minVecSimilarity:
      typeof raw?.retrievalMinSimilarity === 'number'
        ? raw.retrievalMinSimilarity
        : DEFAULT_MIN_VEC_SIMILARITY,
    maxChunks:
      typeof raw?.retrievalMaxChunks === 'number'
        ? raw.retrievalMaxChunks
        : DEFAULT_MAX_CHUNKS,
    // 编译优先路由默认开启；编译层为空时自然零差异（M5 反向验证开关）
    compileRoutingEnabled: raw?.compileRoutingEnabled !== false,
  };
}

/** 静态事实装配为资料块条目（置顶，少量高置信） */
function factToRagChunk(
  fact: Awaited<ReturnType<ReturnType<typeof createStaticKnowledgeService>['retrieve']>>[number],
): RagChunk {
  return {
    documentName: fact.documentName,
    ordinal: 0,
    content: fact.text,
    staticKind: fact.kind,
    documentId: fact.documentId,
    sourceUrl: null,
    pageNo: fact.pageNo,
    paragraphNo: fact.paragraphNo,
  };
}

function chunkToRagChunk(chunk: RetrievedChunk, query?: string): RagChunk {
  const located = query ? locateTableCellInChunk(chunk, query) : null;
  const tableRow = located?.row ?? chunk.tableRowStart;
  return {
    documentName: chunk.documentName,
    ordinal: chunk.ordinal,
    content: chunk.content,
    staticKind: 'chunk',
    documentId: chunk.documentId,
    sourceUrl: chunk.sourceUrl,
    pageNo: chunk.pageNo ?? null,
    paragraphNo: chunk.paragraphNo ?? null,
    charStart: chunk.charStart,
    charEnd: chunk.charEnd,
    sectionPath: chunk.sectionPath,
    ...(chunk.tableNo !== null && chunk.tableNo !== undefined ? { tableNo: chunk.tableNo } : {}),
    ...(tableRow !== null && tableRow !== undefined ? { tableRow } : {}),
    ...(located?.cell ? { tableCell: located.cell } : {}),
  };
}

/**
 * 构造对话编排使用的 RAG 钩子：
 * 静态编译事实（≤2 实体+1 摘要）置顶 + 混合检索分片；两者皆空 /
 * 未配置 embedding 且无静态命中时返回 null（退化为普通对话）。
 */
export function createRagRetriever(deps: ServiceDeps): RagRetriever {
  const retrieval = createRetrievalService(deps);
  const staticKnowledge = createStaticKnowledgeService(deps);

  return async (
    question: string,
    assistant: Assistant,
    signal?: AbortSignal,
  ): Promise<RagContext | null> => {
    const kbIds = assistant.knowledgeBaseIds;
    if (kbIds.length === 0) return null;
    const options = readRetrievalOptions(deps);
    const { compileRoutingEnabled, ...retrievalOptions } = options;

    // v1.5：静态编译事实跨库汇总（各库内部已按实体/摘要上限截断）
    const facts = compileRoutingEnabled
      ? kbIds.flatMap((kbId) => staticKnowledge.retrieve(kbId, question))
      : [];
    const chunks = await retrieval.retrieveMany(
      {
        knowledgeBaseIds: kbIds,
        query: question,
        signal,
      },
      retrievalOptions,
    );
    if (facts.length === 0 && chunks.length === 0) return null;

    const entries: RagChunk[] = [
      ...facts.map(factToRagChunk),
      ...chunks.map((chunk) => chunkToRagChunk(chunk, question)),
    ];

    return {
      citations: toCitations(
        entries.map((entry) => ({
          documentId: entry.documentId!,
          documentName: entry.documentName,
          content: entry.content,
          ordinal: entry.ordinal,
          sourceUrl: entry.sourceUrl ?? null,
          pageNo: entry.pageNo ?? null,
          paragraphNo: entry.paragraphNo ?? null,
          charStart: entry.charStart,
          charEnd: entry.charEnd,
          staticKind: entry.staticKind ?? 'chunk',
          sectionPath: entry.sectionPath,
          tableNo: entry.tableNo,
          tableRow: entry.tableRow,
          tableCell: entry.tableCell,
        })),
      ),
      contextBlock: formatContextBlock(entries),
      chunks: entries,
    };
  };
}

/**
 * v7.54：固定知识库集合的检索回调（任务/协作 knowledge_search 同源）。
 * 空集合零成本返回空；非空复用混合检索 retrieveMany（topK 缺省走默认 4）。
 */
export function createScopedKnowledgeRetriever(
  deps: Pick<ServiceDeps, 'db' | 'cipher'>,
  knowledgeBaseIds: readonly string[],
): (query: string, topK: number, signal?: AbortSignal) => Promise<RetrievedChunk[]> {
  const ids = knowledgeBaseIds.filter(
    (id): id is string => typeof id === 'string' && id.trim().length > 0,
  );
  if (ids.length === 0) return async () => [];
  const retrieval = createRetrievalService(deps);
  return (query, topK, signal) =>
    retrieval.retrieveMany({
      knowledgeBaseIds: ids,
      query,
      topK: topK || DEFAULT_RETRIEVAL_TOP_K,
      signal,
    });
}
