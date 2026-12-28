import {
  createFtsChunkRepository,
  getVectorDimension,
  listChunksByIds,
  listChunksByIdsGlobal,
  recallVectorCandidates,
  searchChunks,
} from '@wbfm/database';
import type { ServiceDeps } from '../services/base/service-deps';
import { resolveEmbeddingTarget } from '../ingestion/embedding-target';
import { diversify, reciprocalRankFusion, type ChannelHits } from './hybrid-fusion';
import { ruleRerank } from './rule-rerank';
import { detectTableIntent } from './table';
import {
  DEFAULT_CANDIDATE_N,
  DEFAULT_MAX_CHUNKS,
  DEFAULT_MAX_PER_DOC,
  DEFAULT_MIN_VEC_SIMILARITY,
  DEFAULT_RETRIEVAL_TOP_K,
  type RetrievalOptions,
  type RetrievedChunk,
  type RetrieveInput,
  type RetrieveManyInput,
} from './contracts/retrieval-contracts';

export {
  DEFAULT_CANDIDATE_N,
  DEFAULT_MAX_CHUNKS,
  DEFAULT_MAX_PER_DOC,
  DEFAULT_MIN_VEC_SIMILARITY,
  DEFAULT_RETRIEVAL_TOP_K,
} from './contracts/retrieval-contracts';
export type {
  RetrievalOptions,
  RetrievedChunk,
  RetrieveInput,
  RetrieveManyInput,
} from './contracts/retrieval-contracts';

export function createRetrievalService(deps: ServiceDeps) {
  async function embedQuery(
    query: string,
    signal?: AbortSignal,
  ): Promise<number[] | null> {
    const target = resolveEmbeddingTarget(deps);
    if (!target) return null;
    const { vectors } = await target.provider.embed({
      model: target.model.modelId,
      input: [query],
      signal,
    });
    return vectors[0] ?? null;
  }

  /** v1.2 纯向量路径（hybridEnabled=false 的严格回退，固定 top4），v1.5 支持多库 */
  async function retrieveVectorOnlyMany(
    kbIds: string[],
    vector: number[],
    topK: number,
  ): Promise<RetrievedChunk[]> {
    const perKb = await Promise.all(
      kbIds.map((knowledgeBaseId) =>
        searchChunks(deps.db, { knowledgeBaseId, vector, k: topK }),
      ),
    );
    return perKb
      .flat()
      .sort((a, b) => a.distance - b.distance)
      .slice(0, topK);
  }

  /**
   * v1.3 混合路径：每库双通道召回 → 跨库 RRF → 多样性 → 规则重排。
   * useVector=false（索引由旧嵌入模型建立，维度不一致）：跳过向量通道只走 FTS，
   * 避免整轮对话因脏索引直接失败；纯向量路径则由调用方返回空结果。
   */
  async function retrieveHybridMany(
    kbIds: string[],
    query: string,
    vector: number[],
    options: Required<Omit<RetrievalOptions, 'hybridEnabled' | 'topK'>>,
    signal?: AbortSignal,
    useVector = true,
  ): Promise<RetrievedChunk[]> {
    // 各库向量候选（软下限策略在库内保持：强相关不足保底时回补次相关）
    const distanceById = new Map<number, number>();
    const channels: ChannelHits[] = [];
    const fts = createFtsChunkRepository(deps.db);

    for (const kb of kbIds) {
      if (useVector) {
        const allVec = recallVectorCandidates(deps.db, {
          knowledgeBaseId: kb,
          vector,
          candidateN: options.candidateN,
        });
        const strongVec = allVec.filter((c) => c.similarity >= options.minVecSimilarity);
        const vecHits = strongVec.length >= options.maxChunks ? strongVec : allVec;
        for (const c of allVec) distanceById.set(c.chunkId, c.distance);
        channels.push({ channel: 'vec', hits: vecHits.map((c) => c.chunkId) });
      }
      channels.push({ channel: 'fts', hits: fts.recallChunkIds(kb, query, options.candidateN) });
    }

    const hasAny = channels.some((c) => c.hits.length > 0);
    if (!hasAny) return [];

    const fused = reciprocalRankFusion(channels);

    // 取融合后候选详情（多库：chunk id 全局唯一，直接跨库回查）
    const singleKb = kbIds.length === 1 ? kbIds[0]! : null;
    const details = singleKb
      ? listChunksByIds(deps.db, { knowledgeBaseId: singleKb, chunkIds: fused.map((h) => h.chunkId) })
      : listChunksByIdsGlobal(deps.db, { chunkIds: fused.map((h) => h.chunkId) });
    if (details.length === 0) return [];

    const detailById = new Map(details.map((d) => [d.chunkId, d]));
    const rrfById = new Map(fused.map((h) => [h.chunkId, h]));

    // 多样性去重（真实文档维度），再按上限截取
    const diverse = diversify(
      fused,
      (chunkId) => detailById.get(chunkId)?.documentId ?? `missing-${chunkId}`,
      { maxPerDoc: options.maxPerDoc },
    ).slice(0, options.maxChunks);
    const orderedDetails = diverse
      .map((hit) => detailById.get(hit.chunkId))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    const scored = ruleRerank(
      orderedDetails.map((detail) => ({
        chunkId: detail.chunkId,
        content: detail.content,
        documentName: detail.documentName,
        channels: rrfById.get(detail.chunkId)?.channels ?? ['vec'],
        rrf: rrfById.get(detail.chunkId)?.rrf ?? 0,
        blockKind: detail.blockKind,
      })),
      query,
      undefined,
      { tableIntent: detectTableIntent(query).isTableIntent },
    );
    const scoreById = new Map(scored.map((s) => [s.chunkId, s.score]));

    return orderedDetails
      .slice()
      .sort(
        (a, b) =>
          (scoreById.get(b.chunkId) ?? 0) - (scoreById.get(a.chunkId) ?? 0) ||
          a.chunkId - b.chunkId,
      )
      .map((detail) => ({
        documentId: detail.documentId,
        documentName: detail.documentName,
        ordinal: detail.ordinal,
        content: detail.content,
        distance: distanceById.get(detail.chunkId) ?? Number.POSITIVE_INFINITY,
        sourceUrl: detail.sourceUrl,
        pageNo: detail.pageNo,
        paragraphNo: detail.paragraphNo,
        charStart: detail.charStart,
        charEnd: detail.charEnd,
        sectionPath: detail.sectionPath,
        blockKind: detail.blockKind,
        tableNo: detail.tableNo,
        tableRowStart: detail.tableRowStart,
        tableRowEnd: detail.tableRowEnd,
      }));
  }

  return {
    async retrieve(input: RetrieveInput, options: RetrievalOptions = {}): Promise<RetrievedChunk[]> {
      return this.retrieveMany(
        {
          knowledgeBaseIds: [input.knowledgeBaseId],
          query: input.query,
          ...(input.topK ? { topK: input.topK } : {}),
          ...(input.signal ? { signal: input.signal } : {}),
        },
        options,
      );
    },

    /**
     * v1.5 多库联合检索：query 只 embed 一次，各库分别召回，跨库 RRF 融合后
     * 统一多样性去重与规则重排（混量纲由 RRF k=60 天然归一）；空库数组零成本返回。
     */
    async retrieveMany(
      input: RetrieveManyInput,
      options: RetrievalOptions = {},
    ): Promise<RetrievedChunk[]> {
      const kbIds = [...new Set(input.knowledgeBaseIds)].filter(Boolean);
      const trimmed = input.query.trim();
      if (!trimmed || kbIds.length === 0) return [];

      let vector: number[] | null = null;
      let embedFailed = false;
      try {
        vector = await embedQuery(trimmed, input.signal);
      } catch (error) {
        if (input.signal?.aborted) throw error;
        // v7.70：嵌入服务故障不应让整轮检索失败，混合模式降级关键词通道
        embedFailed = true;
        console.warn('[retrieval] 查询向量生成失败，降级关键词检索:', error);
      }
      if (!vector && !embedFailed) return [];
      const topK = input.topK ?? DEFAULT_RETRIEVAL_TOP_K;
      // 切换嵌入模型后旧索引维度不一致：会话不应因此整体失败，降级为关键词通道
      const tableDimension = getVectorDimension(deps.db);
      const vectorUsable =
        vector !== null && (tableDimension === null || tableDimension === vector.length);

      if (options.hybridEnabled === false) {
        return vector && vectorUsable ? retrieveVectorOnlyMany(kbIds, vector, topK) : [];
      }
      return retrieveHybridMany(
        kbIds,
        trimmed,
        vector ?? [],
        {
          candidateN: options.candidateN ?? DEFAULT_CANDIDATE_N,
          minVecSimilarity: options.minVecSimilarity ?? DEFAULT_MIN_VEC_SIMILARITY,
          maxPerDoc: options.maxPerDoc ?? DEFAULT_MAX_PER_DOC,
          maxChunks: options.maxChunks ?? DEFAULT_MAX_CHUNKS,
        },
        input.signal,
        vectorUsable,
      );
    },
  };
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;
