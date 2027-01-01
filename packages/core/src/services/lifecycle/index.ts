/** v7.55：绑定引用生命周期（清理 + 幂等 repair） */
export {
  purgeAssistantReferences,
  purgeKnowledgeBaseReferences,
  type KnowledgeReferenceCleanupCounts,
} from './references';
export { purgeMcpServerReferences, purgeSkillReferences } from './capability-references';
export { repairDanglingBindings, type RepairBindingsResult } from './repair';
export {
  SELF_DATA_TABLES,
  summarizeSelfData,
  type SelfDataSummary,
  type SelfDataTable,
} from './self-data';
