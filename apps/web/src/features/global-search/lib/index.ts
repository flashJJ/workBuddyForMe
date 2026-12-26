export {
  GLOBAL_SEARCH_SCOPES,
  assembleGroups,
  groupChatHitsByProject,
  isGlobalSearchScope,
  mapEventsToHits,
  type GlobalSearchEventScope,
  type ProjectChatHitGroup,
  type RawSearchEvent,
} from './map-events';
export { mapDocumentHit, searchKnowledge } from './knowledge-search';
export {
  CITATION_MAX_LENGTH,
  TASK_DRAFT_MAX_LENGTH,
  buildHitCitation,
  buildHitTaskDraft,
  buildHitTaskHref,
} from './citation';
export {
  MAX_RECENT_SEARCHES,
  RECENT_SEARCH_KEY,
  clearRecentSearches,
  readRecentSearches,
  rememberSearch,
} from './recent-searches';
