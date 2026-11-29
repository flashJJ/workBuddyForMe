export {
  createDatabase,
  initDatabase,
  getDatabase,
  closeDatabase,
  ensureMessagesFts,
  __setDatabaseForTest,
  type DatabaseInstance,
} from './client';
export { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './migrations/runner';
export { migrateV001 } from './migrations/v001-initial-schema';
export {
  ensureVectorTable,
  getVectorDimension,
  insertChunkVectors,
  deleteVectorsByDocument,
  searchChunks,
  recallVectorCandidates,
  listChunksByIds,
  listChunksByIdsGlobal,
  listChunkVectorsByKb,
  normalizeVector,
  VECTOR_DIM_META_KEY,
  type ChunkVectorRow,
  type ChunkCandidate,
  type ChunkVectorScanRow,
} from './vector';
export { type ChunkSearchResult } from './chunk-detail';
export {
  ensureMemoryVectorTable,
  getMemoryVectorDimension,
  upsertMemoryVector,
  deleteMemoryVector,
  deleteAllMemoryVectors,
  searchMemoryVectors,
  MEMORY_VECTOR_DIM_META_KEY,
  type MemoryVectorRow,
  type MemorySearchResult,
} from './memory-vector';
export * from './repositories/index';
export { getMeta, setMeta } from './meta';
export { nowIso, timestamps } from './utils/time';
export {
  buildFtsQuery,
  buildTrigramQuery,
  isCjkChar,
  normalizeForFtsIndex,
  tokenizeForFts,
} from './fts-tokenize';
export { createFtsChunkRepository, type FtsChunkRow } from './fts-chunk-repo';
