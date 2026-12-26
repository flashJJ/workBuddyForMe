import type { SearchAction, SearchDomain } from '@wbfm/shared/schemas';

/** v4.18：全局检索结果（与 @wbfm/shared/schemas 契约一致） */
export interface GlobalSearchHit {
  domain: SearchDomain;
  id: string;
  title: string;
  snippet: string;
  timestamp: string | null;
  deepLink: string;
  action: SearchAction;
  /** v7.41：对话命中所属项目（未分组为 null；仅对话域返回） */
  projectId?: string | null;
  projectName?: string | null;
}

export interface GlobalSearchGroup {
  domain: SearchDomain;
  hits: GlobalSearchHit[];
}
