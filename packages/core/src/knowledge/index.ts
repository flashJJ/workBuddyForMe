/** @域 barrel 知识编译（v1.3 M2：规则抽取/缝合定位/编译优先路由/编译器） */
export {
  splitSentences,
  isTitleLike,
  hasDefinitionSignal,
  type TextSpan,
} from './extract/text-units';
export {
  extractRuleSummary,
  extractKeyTerms,
  type RuleSummary,
} from './extract/rule-extractor';
export {
  extractRuleEntities,
  normalizeEntityName,
  MODEL_PATTERN,
  type EntitySpec,
  type EntityMentionSpec,
  type EntityKind,
} from './extract/entity-extractor';
export {
  stitchChunks,
  overlapLength,
  type StitchChunk,
  type StitchedDocument,
  type CharRun,
} from './extract/stitch-chunks';
export {
  locateMention,
  locateMentions,
  locateContexts,
  type MentionLocation,
  type MentionSpan,
  type LocatedMention,
  type LocatedContext,
} from './extract/locate-mentions';
export {
  analyzeQuery,
  isEntityMentioned,
  isSummaryRelevant,
  selectStaticKnowledge,
  type QuerySignals,
  type StaticFact,
  type StaticFactKind,
  type StaticSelectorOptions,
  type SelectorEntity,
  type SelectorMention,
  type SelectorSummary,
  type SelectorRelation,
} from './extract/static-selector';
export * from './relations';
export { createStaticKnowledgeService, type StaticKnowledgeService } from './extract/static-knowledge-service';
export {
  detectConflicts,
  type ConflictItem,
  type ConflictValue,
  type ConflictOccurrence,
  type ConflictEntity,
  type ConflictMention,
  type ClaimDimension,
} from './governance/conflict-detector';
export {
  detectDuplicatePairs,
  normalizeDocumentTitle,
  type DuplicatePair,
  type DuplicateDoc,
  type DuplicateReason,
  type ChunkNeighborHit,
} from './governance/duplicate-detector';
export {
  createKnowledgeGovernanceService,
  type KnowledgeGovernanceService,
} from './governance/knowledge-governance-service';
export { createLlmKnowledgeEnhancer, validateLlmSeed, type LlmEnhancerOptions } from './compile/llm-enhancer';
export {
  createCompileRunnerService,
  type CompileRunnerService,
  type CompileScope,
  type CompileScopeOptions,
  type CompileStatusCounts,
  type CompileStatusSnapshot,
} from './compile/compile-runner-service';
export {
  createCompileQueueService,
  getCompileQueueService,
  resetCompileQueueServiceForTest,
  type CompileQueueService,
  type CompileQueueJob,
  type CompileQueueEvent,
  type CompileKbProgress,
  type CompileEnqueueResult,
  type CompileCancelResult,
} from './compile/compile-queue-service';
export {
  compileDocument,
  type CompiledSeed,
  type KnowledgeEntitySeed,
  type KnowledgeEnhancer,
  type CompileDocumentOptions,
  type CompileDocumentResult,
} from './compile/knowledge-compiler';
export {
  ensureStarterKnowledgeBases,
  type KnowledgeSeeder,
  type KnowledgeSeedFields,
} from './seed-starter-knowledge-bases';
