import { createSelfRepository } from '@wbfm/database';
import { SELF_DESIRE_MAX_OPEN } from '@wbfm/shared/constants';
import type {
  SelfDate,
  SelfDesire,
  SelfEvent,
  SelfMemory,
  SelfProfile,
  SelfReflection,
  SelfStrategy,
  SelfTemporalOverview,
} from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { recordSelfEvent } from './self-audit';
import { ensureSelfProfile } from './self-profile';
import { resolveSelfKey } from './self-key';
import { buildSelfTemporal } from './temporal/self-review';

/**
 * v5.8 面板聚合与导出（M7）：
 * - 概览统计供设置页顶卡展示；
 * - 导出为契约第 7 节的 JSON 快照与「她的一页」Markdown。
 */

export interface SelfOverview {
  profile: SelfProfile;
  counts: {
    memories: number;
    candidates: number;
    desires: number;
    strategies: number;
  };
  settings: {
    selfMemoryEnabled: boolean;
    selfReflectEnabled: boolean;
    selfIdleExpressionEnabled: boolean;
    selfInitiativeEnabled: boolean;
    selfInitiativeDailyLimit: number;
    selfInitiativeMinGapMinutes: number;
  };
  /** v5.10：相处天数、上次聊天、下一个日子与本周统计 */
  temporal: SelfTemporalOverview;
}

/** 面板进入即确保档案存在（不生成自述，生成由 /api/self/awaken 负责） */
export function getSelfOverview(
  deps: ServiceDeps,
  options: { selfKey?: string } = {},
): SelfOverview {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const { profile } = ensureSelfProfile(deps, { selfKey });
  const repo = createSelfRepository(deps.db);
  const memoryCounts = repo.memories.countByStatus(selfKey);
  const settings = createSettingsService(deps).get();
  return {
    profile,
    counts: {
      memories: memoryCounts.active,
      candidates: memoryCounts.candidates,
      desires: Math.min(repo.desires.countOpen(selfKey), SELF_DESIRE_MAX_OPEN),
      strategies: repo.strategies.countActive(selfKey),
    },
    settings: {
      selfMemoryEnabled: settings.selfMemoryEnabled !== false,
      selfReflectEnabled: settings.selfReflectEnabled !== false,
      selfIdleExpressionEnabled: settings.selfIdleExpressionEnabled !== false,
      selfInitiativeEnabled: settings.selfInitiativeEnabled === true,
      selfInitiativeDailyLimit: settings.selfInitiativeDailyLimit ?? 3,
      selfInitiativeMinGapMinutes: settings.selfInitiativeMinGapMinutes ?? 180,
    },
    temporal: buildSelfTemporal(deps, { selfKey }),
  };
}

/** 反思历史（新→旧），供面板「叙事版本」列表 */
export function listSelfReflections(
  deps: ServiceDeps,
  options: { selfKey?: string; limit?: number } = {},
): SelfReflection[] {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  return createSelfRepository(deps.db).reflections.list(selfKey, options.limit ?? 20);
}

export function getSelfReflection(deps: ServiceDeps, id: string): SelfReflection | null {
  return createSelfRepository(deps.db).reflections.findById(id);
}

export function listSelfStrategies(
  deps: ServiceDeps,
  options: { selfKey?: string; status?: 'active' | 'retired'; limit?: number } = {},
): SelfStrategy[] {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  return createSelfRepository(deps.db).strategies.list(selfKey, {
    status: options.status,
    limit: options.limit ?? 50,
  });
}

/** 审计最近列表（只读，不写新事件） */
export function listSelfEvents(
  deps: ServiceDeps,
  options: { selfKey?: string; limit?: number } = {},
): SelfEvent[] {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  return createSelfRepository(deps.db).events.list(selfKey, options.limit ?? 50);
}

export interface SelfExportSnapshot {  format: 'wbfm-self-export';
  version: 1;
  exportedAt: string;
  self: { selfKey: string; profile: SelfProfile | null };
  memories: SelfMemory[];
  desires: SelfDesire[];
  reflections: SelfReflection[];
  strategies: SelfStrategy[];
  events: SelfEvent[];
  dates: SelfDate[];
}

/** 全量导出：只含自我域数据，不含聊天原文、密钥与设置全文 */
export function exportSelfSnapshot(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): SelfExportSnapshot {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const snapshot: SelfExportSnapshot = {
    format: 'wbfm-self-export',
    version: 1,
    exportedAt: (options.now ?? new Date()).toISOString(),
    self: { selfKey, profile: repo.profile.find(selfKey) },
    memories: repo.memories.list(selfKey, { limit: 200 }),
    desires: repo.desires.list(selfKey, { limit: 200 }),
    reflections: repo.reflections.list(selfKey, 100),
    strategies: repo.strategies.list(selfKey, { limit: 200 }),
    events: repo.events.list(selfKey, 200),
    dates: repo.dates.list(selfKey, 200),
  };
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'export',
    summary: `导出自我数据：${snapshot.memories.length} 条记忆、${snapshot.desires.length} 条心愿、${snapshot.dates.length} 条纪念日`,
  });
  return snapshot;
}

function formatTime(iso: string | null): string {
  if (!iso) return '——';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** Markdown「她的一页」：档案 + 叙事 + 最近 10 条记忆 + 心愿 + 策略 */
export function selfSnapshotToMarkdown(snapshot: SelfExportSnapshot): string {
  const profile = snapshot.self.profile;
  const lines: string[] = ['# 她的一页', ''];
  if (!profile) {
    lines.push('> 这个形象还没有自我档案。', '');
    return lines.join('\n');
  }
  lines.push(`- 名字：${profile.displayName}`);
  lines.push(`- 自称：${profile.selfReference ?? '我'}`);
  lines.push(`- 叙事版本：第 ${profile.narrativeVersion} 版（${formatTime(profile.updatedAt)}）`);
  lines.push(`- 状态：${profile.status}`);
  lines.push('');
  if (profile.origin) {
    lines.push('## 她记得的来历', '', profile.origin, '');
  }
  if (profile.narrative) {
    lines.push('## 当前叙事', '', profile.narrative, '');
  }
  const listSection = (title: string, items: string[]) => {
    if (items.length === 0) return;
    lines.push(`## ${title}`, '');
    for (const item of items) lines.push(`- ${item}`);
    lines.push('');
  };
  listSection('她认为自己的性格', profile.traits);
  listSection('她自己的喜欢', profile.likes);
  listSection('她自己的不喜欢', profile.dislikes);
  listSection('她给自己定的边界', profile.boundaries);

  const memories = snapshot.memories.filter((item) => item.status === 'active').slice(0, 10);
  if (memories.length > 0) {
    lines.push('## 她最近记得', '');
    for (const memory of memories) {
      lines.push(`- （${memory.kind}）${memory.content}`);
    }
    lines.push('');
  }
  const desires = snapshot.desires.filter((item) => item.status === 'open');
  if (desires.length > 0) {
    lines.push('## 她现在想做', '');
    for (const desire of desires) {
      lines.push(`- （${desire.kind}，强度 ${desire.intensity.toFixed(2)}）${desire.content}`);
    }
    lines.push('');
  }
  const strategies = snapshot.strategies.filter((item) => item.status === 'active');
  if (strategies.length > 0) {
    lines.push('## 她学会的做法', '');
    for (const strategy of strategies) {
      lines.push(
        `- ${strategy.statement}（置信度 ${strategy.confidence.toFixed(2)}，${strategy.successes}/${strategy.trials}）`,
      );
    }
    lines.push('');
  }
  if (snapshot.dates.length > 0) {
    lines.push('## 她记得的日子', '');
    for (const date of snapshot.dates) {
      const ordinal = date.year === null ? '' : `（${date.year} 年起）`;
      const state = date.enabled ? '' : '（已停用）';
      lines.push(`- ${date.month} 月 ${date.day} 日 ${date.title}${ordinal}${state}`);
    }
    lines.push('');
  }
  lines.push('---', '', `导出时间：${formatTime(snapshot.exportedAt)}`);
  return lines.join('\n');
}
