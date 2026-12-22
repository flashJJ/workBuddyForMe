/** 纯向量回退路径的固定条数（与 v1.2 行为严格一致） */
export const DEFAULT_RETRIEVAL_TOP_K = 4;

/** v1.3 混合检索默认参数 */
export const DEFAULT_CANDIDATE_N = 20;
export const DEFAULT_MAX_CHUNKS = 8;
export const DEFAULT_MIN_VEC_SIMILARITY = 0.55;
export const DEFAULT_MAX_PER_DOC = 3;

export interface RetrievedChunk {
  documentId: string;
  documentName: string;
  ordinal: number;
  content: string;
  /**
   * sqlite-vec L2 距离，越小越相似。FTS 命中但未进入向量候选的片段取
   * Infinity 哨兵（摄取保证每片都有向量，只是不在本路 topN 内），排序时
   * 自然排在有向量距离的片段之后，除非被规则重排的字面信号提升。
   */
  distance: number;
  /** v0.3：网页剪藏来源 URL，本地上传文档为 null */
  sourceUrl: string | null;
  /** v1.3：PDF 页码（无则 null） */
  pageNo?: number | null;
  /** v1.3：段落序号（无则 null） */
  paragraphNo?: number | null;
  /** v1.3：分片在归一化文档中的字符区间 */
  charStart?: number;
  charEnd?: number;
  /** v2.19：章节路径/块类型/表格定位（旧分片为空结构） */
  sectionPath?: string[];
  blockKind?: string | null;
  tableNo?: number | null;
  tableRowStart?: number | null;
  tableRowEnd?: number | null;
}

export interface RetrieveInput {
  knowledgeBaseId: string;
  query: string;
  topK?: number;
  signal?: AbortSignal;
}

/** v1.5 多库检索入参（query embedding 只计算一次，跨库召回后统一融合） */
export interface RetrieveManyInput {
  knowledgeBaseIds: string[];
  query: string;
  topK?: number;
  signal?: AbortSignal;
}

/** v1.3 检索选项；缺省即全增强（混合+规则重排），关 hybrid 严格回退 v1.2 纯向量 */
export interface RetrievalOptions {
  /** 混合检索（向量+FTS+RRF+规则重排），默认 true；false=v1.2 纯向量 top4 */
  hybridEnabled?: boolean;
  /** 每路候选池大小 */
  candidateN?: number;
  /** 向量相似度下限（单位向量 sim=1-distance/2），低于不入候选 */
  minVecSimilarity?: number;
  /** 同一文档最多保留片段数（多样性去重） */
  maxPerDoc?: number;
  /** 最终注入片段上限（配合 v1.1 token 预算装配） */
  maxChunks?: number;
}
