/** sqlite-vec 向量存储（v7.22 拆分：核心/查询分册，原路径转发） */
export {
  VECTOR_DIM_META_KEY,
  normalizeVector,
  getVectorDimension,
  ensureVectorTable,
  insertChunkVectors,
  deleteVectorsByDocument,
  type ChunkVectorRow,
  type ChunkCandidate,
} from './vector/vector-core';
export {
  searchChunks,
  recallVectorCandidates,
  listChunkVectorsByKb,
  listChunksByIds,
  listChunksByIdsGlobal,
  type ChunkVectorScanRow,
} from './vector/vector-query';
