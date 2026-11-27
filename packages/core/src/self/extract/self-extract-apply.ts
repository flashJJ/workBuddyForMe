import { createSelfRepository } from '@wbfm/database';
import { SELF_CANDIDATE_TTL_DAYS, SELF_DESIRE_TTL_DAYS } from '@wbfm/shared/constants';
import type { SelfMemoryKind } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import type { SelfExtraction } from './self-extract';
import {
  isAcceptableSelfMemory,
  isSimilarSelfContent,
  normalizeSelfContent,
} from './self-extract-filter';

/** T1：涉及承诺/边界/自我定义，先落候选，等用户确认后才参与注入 */
const REVIEW_KINDS = new Set<SelfMemoryKind>(['promise', 'boundary', 'belief']);

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ApplySelfExtractionParams {
  selfKey: string;
  extracted: SelfExtraction;
  conversationId: string;
  sourceMessageId: string;
  /** 注入时钟便于测试；缺省当前时间 */
  now?: Date;
}

export interface ApplySelfExtractionResult {
  inserted: number;
  updated: number;
  superseded: number;
  skipped: number;
  desires: number;
}

function isValidIso(value: string | null): value is string {
  if (!value) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp);
}

function auditMemory(
  deps: ServiceDeps,
  selfKey: string,
  action: 'memory.extract' | 'memory.supersede' | 'memory.archive',
  targetId: string | null,
  summary: string,
): void {
  recordSelfEvent(deps, {
    selfKey,
    actor: 'self',
    action,
    targetKind: 'memory',
    targetId,
    summary,
  });
}

/** 7 天候选到期归档：抽取前自愈，不依赖额外定时任务 */
export function archiveStaleSelfCandidates(
  deps: ServiceDeps,
  selfKey: string,
  now = new Date(),
): number {
  const repo = createSelfRepository(deps.db);
  const cutoff = new Date(now.getTime() - SELF_CANDIDATE_TTL_DAYS * DAY_MS).toISOString();
  const archived = repo.memories.archiveStaleCandidates(selfKey, cutoff);
  if (archived > 0) {
    auditMemory(deps, selfKey, 'memory.archive', null, `候选到期归档 ${archived} 条`);
  }
  return archived;
}

/**
 * 写入抽取结果：内容红线兜底、T0/T1 分级、subjectKey 去重/取代、无主体近 7 天同文去重。
 * 任何单条失败只跳过该条，不影响其余条目。
 */
export function applySelfExtraction(
  deps: ServiceDeps,
  params: ApplySelfExtractionParams,
): ApplySelfExtractionResult {
  const repo = createSelfRepository(deps.db);
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  archiveStaleSelfCandidates(deps, params.selfKey, now);

  const result: ApplySelfExtractionResult = {
    inserted: 0,
    updated: 0,
    superseded: 0,
    skipped: 0,
    desires: 0,
  };

  for (const candidate of params.extracted.memories) {
    if (!isAcceptableSelfMemory(candidate.content)) {
      result.skipped += 1;
      continue;
    }
    const reviewRequired = REVIEW_KINDS.has(candidate.kind);
    const status = reviewRequired ? 'candidate' : 'active';
    const occurredAt = isValidIso(candidate.occurredAt) ? candidate.occurredAt : nowIso;

    if (candidate.subjectKey) {
      const existing = repo.memories.findActiveBySubject(params.selfKey, candidate.subjectKey);
      if (existing) {
        if (isSimilarSelfContent(existing.content, candidate.content)) {
          repo.memories.update(existing.id, {
            importance: Math.max(existing.importance, candidate.importance),
            confidence: Math.max(existing.confidence, candidate.confidence),
          });
          result.updated += 1;
          auditMemory(deps, params.selfKey, 'memory.extract', existing.id, `更新：${candidate.content}`);
          continue;
        }
        repo.memories.update(existing.id, { status: 'superseded' });
        result.superseded += 1;
        auditMemory(
          deps,
          params.selfKey,
          'memory.supersede',
          existing.id,
          `被新记忆取代：${existing.content}`,
        );
      }
    } else {
      const duplicate = repo.memories.findRecentByContent(
        params.selfKey,
        candidate.content,
        sevenDaysAgo,
      );
      if (duplicate) {
        result.skipped += 1;
        continue;
      }
    }

    const memory = repo.memories.add({
      selfKey: params.selfKey,
      kind: candidate.kind,
      content: candidate.content,
      importance: candidate.importance,
      confidence: candidate.confidence,
      status,
      source: 'extract',
      sourceConversationId: params.conversationId,
      sourceMessageId: candidate.evidenceMessageId ?? params.sourceMessageId,
      subjectKey: candidate.subjectKey,
      occurredAt,
      reviewRequired,
    });
    result.inserted += 1;
    auditMemory(
      deps,
      params.selfKey,
      'memory.extract',
      memory.id,
      reviewRequired ? `新增待确认：${candidate.content}` : `新增：${candidate.content}`,
    );
  }

  // 心愿：同文不重复；默认 14 天过期
  const openDesires = repo.desires.list(params.selfKey, { status: 'open', limit: 200 });
  for (const desire of params.extracted.desires) {
    const normalized = normalizeSelfContent(desire.content);
    const existing = openDesires.find(
      (item) => normalizeSelfContent(item.content) === normalized,
    );
    if (existing) {
      if (desire.intensity > existing.intensity) {
        repo.desires.update(existing.id, { intensity: desire.intensity });
      }
      continue;
    }
    const expiresAt = new Date(
      now.getTime() + SELF_DESIRE_TTL_DAYS * DAY_MS,
    ).toISOString();
    const created = repo.desires.add({
      selfKey: params.selfKey,
      kind: desire.kind,
      content: desire.content,
      intensity: desire.intensity,
      source: 'extract',
      expiresAt,
    });
    openDesires.push(created);
    result.desires += 1;
    recordSelfEvent(deps, {
      selfKey: params.selfKey,
      actor: 'self',
      action: 'desire.create',
      targetKind: 'desire',
      targetId: created.id,
      summary: `新增心愿：${desire.content}`,
    });
  }

  return result;
}
