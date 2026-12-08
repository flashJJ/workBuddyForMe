/** 旧演出生成器 settings KV 中的线索；仅用于 v6.21 安全解析与迁移。 */
export interface LegacyStoryThread {
  id: string;
  title: string;
  theme: string;
  tags: string[];
  cliffhanger: string | null;
  sceneIds: string[];
  lastAt: number;
  status: 'open' | 'closed';
}

export interface LegacyStoryRecentEntry {
  sceneId: string;
  theme: string;
  tags: string[];
  props: string[];
  linePools: string[];
  at: number;
  moods?: Array<'good' | 'normal' | 'low'>;
  hours?: { from: number; to: number }[];
}

export interface LegacyStoryState {
  /** 最近在前 */
  threads: LegacyStoryThread[];
  recent: LegacyStoryRecentEntry[];
  cliffhanger: { text: string; sceneId: string; at: number } | null;
  usedTags: string[];
}

export interface LegacyStoryParseResult {
  state: LegacyStoryState;
  scanned: number;
  skipped: number;
}
