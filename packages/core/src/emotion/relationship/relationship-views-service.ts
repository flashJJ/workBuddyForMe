import {
  createEmotionEventRepository,
  createEmotionStateRepository,
  createEventUsageRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { Language } from '@wbfm/shared/constants';
import { createDefaultEmotionState } from '@wbfm/shared/schemas';
import { displayLevelOf } from '../relationship-kernel';
import {
  aggregateRelationshipReport,
  REPORT_SECTION_KEYS,
  type ReportSectionKey,
} from '../relationship-report';
import { renderRelationshipReportHtml } from '../relationship-report-html';

/**
 * v7.70 ARC-04 第三批：关系总览与关系报告聚合自路由下沉（只读、本地、不写库）。
 * 放在 emotion/relationship 子目录以避开 emotion 目录 25 文件的存量预算基线。
 */
export interface SelfRelationshipAvatarView {
  selfKey: string;
  /** 当前形象 */
  current: boolean;
  level: number;
  highestLevelEver: number;
  intimacy: number;
  trust: number;
  milestones: number;
  /** 最近一次情绪状态更新时间（ISO；无状态为 null） */
  updatedAt: string | null;
  /** 用户导入 VRM 的展示名；内置 Live2D/VRM 由前端 i18n 解析 */
  userAvatarName: string | null;
}

/**
 * 列出各形象的关系概览（只读）：情绪/关系按 selfKey 归属；一次返回全部形象，
 * 当前形象尚无状态行时给一行默认值，避免面板空白。
 */
export function listSelfRelationshipAvatars(
  db: DatabaseInstance,
  options: { currentSelfKey: string; avatarNames: ReadonlyMap<string, string> },
): SelfRelationshipAvatarView[] {
  const { currentSelfKey, avatarNames } = options;
  const states = createEmotionStateRepository(db).list();
  const milestoneCounts = new Map<string, number>();
  for (const milestone of createRelationshipMilestoneRepository(db).listAll()) {
    milestoneCounts.set(milestone.selfKey, (milestoneCounts.get(milestone.selfKey) ?? 0) + 1);
  }
  const known = new Set(states.map((state) => state.selfKey));
  const rows: SelfRelationshipAvatarView[] = states.map((state) => ({
    selfKey: state.selfKey,
    current: state.selfKey === currentSelfKey,
    level: displayLevelOf(state.state.relationship, state.state.relation),
    highestLevelEver: state.state.relationship.highestLevelEver,
    intimacy: state.state.relation.intimacy,
    trust: state.state.relation.trust,
    milestones: milestoneCounts.get(state.selfKey) ?? 0,
    updatedAt: state.updatedAt,
    userAvatarName: avatarNames.get(state.selfKey.replace(/^vrm:/, '')) ?? null,
  }));
  if (!known.has(currentSelfKey)) {
    const fallback = createDefaultEmotionState(Date.now());
    rows.push({
      selfKey: currentSelfKey,
      current: true,
      level: displayLevelOf(fallback.relationship, fallback.relation),
      highestLevelEver: fallback.relationship.highestLevelEver,
      intimacy: fallback.relation.intimacy,
      trust: fallback.relation.trust,
      milestones: milestoneCounts.get(currentSelfKey) ?? 0,
      updatedAt: null,
      userAvatarName: avatarNames.get(currentSelfKey.replace(/^vrm:/, '')) ?? null,
    });
  }
  rows.sort((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    return (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '');
  });
  return rows;
}

export interface RelationshipReportExportInput {
  locale?: Language;
  sections?: ReportSectionKey[];
  excludeAssistantIds?: string[];
  excludeMilestoneIds?: string[];
  seriesDays?: number;
}

export interface RelationshipReportDocument {
  html: string;
  locale: Language;
  filename: string;
  asciiName: string;
}

/** 本地只读聚合 → 自包含单文件 HTML（不写库、不发网络；剔除项在聚合入口过滤） */
export function buildRelationshipReportDocument(
  db: DatabaseInstance,
  selfKey: string,
  input: RelationshipReportExportInput,
): RelationshipReportDocument {
  const nowMs = Date.now();
  const selfProfile = createSelfRepository(db).profile.find(selfKey);
  const selfName = selfProfile?.displayName?.trim() || selfKey;
  const states = createEmotionStateRepository(db)
    .list()
    .filter((s) => s.selfKey === selfKey);
  const events = createEmotionEventRepository(db)
    .listAll()
    .filter((e) => e.selfKey === selfKey);
  const milestones = createRelationshipMilestoneRepository(db)
    .listAll()
    .filter((m) => m.selfKey === selfKey);
  const usage = createEventUsageRepository(db).listAll({
    sinceMs: nowMs - 90 * 24 * 3600_000,
  });
  const data = aggregateRelationshipReport({
    nowMs,
    states: states.map((s) => ({ assistantId: selfKey, name: selfName, state: s.state })),
    events: events.map((event) => ({ ...event, assistantId: selfKey })),
    milestones: milestones.map((milestone) => ({ ...milestone, assistantId: selfKey })),
    eventUsage: usage.map((u) => ({ outcome: u.outcome, reason: u.reason, playedAt: u.playedAt })),
    options: {
      excludeAssistantIds: input.excludeAssistantIds,
      excludeMilestoneIds: input.excludeMilestoneIds,
      seriesDays: input.seriesDays,
    },
  });
  const locale: Language = input.locale === 'en-US' ? 'en-US' : 'zh-CN';
  const html = renderRelationshipReportHtml(data, {
    locale,
    sections: input.sections ?? REPORT_SECTION_KEYS,
  });
  const filename = locale === 'en-US' ? 'relationship-report.html' : '关系报告.html';
  return { html, locale, filename, asciiName: 'relationship-report.html' };
}
