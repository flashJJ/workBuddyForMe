import { createSelfRepository } from '@wbfm/database';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import {
  SELF_NARRATIVE_MAX_CHARS,
  SELF_ORIGIN_MAX_CHARS,
} from '@wbfm/shared/constants';
import type { SelfProfile } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';

/** v5.8 自我档案：建档、读取、用户编辑、重置。 */

const DISPLAY_NAME_MAX_CHARS = 30;
const LIST_MAX_ITEMS = 8;
const LIST_ITEM_MAX_CHARS = 40;

export interface EnsureSelfProfileInput {
  selfKey?: string;
  card?: ParsedCharacterCard | null;
}

export interface EnsureSelfProfileResult {
  profile: SelfProfile;
  created: boolean;
}

export interface SelfProfileUpdateInput {
  displayName?: string;
  selfReference?: string | null;
  origin?: string | null;
  traits?: string[];
  likes?: string[];
  dislikes?: string[];
  boundaries?: string[];
}

function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function clampList(value: string[] | undefined): string[] | undefined {
  if (!value) return undefined;
  return value
    .map((item) => clampText(item, LIST_ITEM_MAX_CHARS))
    .filter(Boolean)
    .slice(0, LIST_MAX_ITEMS);
}

/** 首次启用建档：已存在时原样返回，绝不覆盖用户编辑。 */
export function ensureSelfProfile(
  deps: ServiceDeps,
  input: EnsureSelfProfileInput = {},
): EnsureSelfProfileResult {
  const selfKey = input.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const existing = repo.profile.find(selfKey);
  if (existing) return { profile: existing, created: false };

  const profile = repo.profile.ensure({
    selfKey,
    displayName: clampText(input.card?.name ?? '她', DISPLAY_NAME_MAX_CHARS) || '她',
    selfReference: '我',
  });
  recordSelfEvent(deps, {
    selfKey,
    actor: 'system',
    action: 'profile.create',
    targetKind: 'profile',
    targetId: profile.id,
    summary: `建立自我档案：${profile.displayName}`,
  });
  return { profile, created: true };
}

export function getSelfProfile(deps: ServiceDeps, selfKey?: string): SelfProfile | null {
  return createSelfRepository(deps.db).profile.find(selfKey ?? resolveSelfKey(deps));
}

/** 暂停 / 恢复：暂停后不注入、不抽取、不发起，档案与记忆保留 */
export function setSelfProfileStatus(
  deps: ServiceDeps,
  status: 'active' | 'paused',
  options: { selfKey?: string } = {},
): SelfProfile | null {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.update(selfKey, { status });
  if (!profile) return null;
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: status === 'paused' ? 'pause' : 'resume',
    targetKind: 'profile',
    targetId: profile.id,
    summary: status === 'paused' ? '用户暂停她的自我' : '用户恢复她的自我',
  });
  return profile;
}

/** 用户编辑：只接受面板字段，列表做长度与条数钳制。 */export function updateSelfProfile(
  deps: ServiceDeps,
  selfKey: string,
  input: SelfProfileUpdateInput,
): SelfProfile | null {
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.update(selfKey, {
    displayName: input.displayName?.trim()
      ? clampText(input.displayName, DISPLAY_NAME_MAX_CHARS)
      : undefined,
    selfReference:
      input.selfReference === undefined
        ? undefined
        : input.selfReference === null
          ? null
          : clampText(input.selfReference, 20) || null,
    origin:
      input.origin === undefined
        ? undefined
        : input.origin === null
          ? null
          : clampText(input.origin, SELF_ORIGIN_MAX_CHARS),
    traits: clampList(input.traits),
    likes: clampList(input.likes),
    dislikes: clampList(input.dislikes),
    boundaries: clampList(input.boundaries),
  });
  if (!profile) return null;
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'profile.update',
    targetKind: 'profile',
    targetId: profile.id,
    summary: '用户编辑自我档案',
  });
  return profile;
}

export interface ResetSelfResult {
  profile: SelfProfile;
  archivedMemories: number;
  expiredDesires: number;
  retiredStrategies: number;
}

/**
 * 重置：归档全部自传体记忆、过期全部心愿、退役全部策略，叙事与来历归零。
 * 档案行保留（selfKey 不变），审计保号。
 */
export function resetSelfProfile(deps: ServiceDeps, selfKey?: string): ResetSelfResult | null {
  const key = selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.reset(key);
  if (!profile) return null;
  const archivedMemories = repo.memories.archiveAll(key);
  const expiredDesires = repo.desires.expireAll(key);
  const retiredStrategies = repo.strategies.retireAll(key);
  recordSelfEvent(deps, {
    selfKey: key,
    actor: 'user',
    action: 'profile.reset',
    targetKind: 'profile',
    targetId: profile.id,
    summary: `重置自我：归档 ${archivedMemories} 条记忆、${expiredDesires} 条心愿、${retiredStrategies} 条策略`,
  });
  return { profile, archivedMemories, expiredDesires, retiredStrategies };
}

/** 反思应用时写入叙事；版本号由调用方控制（M4）。 */
export function setSelfNarrative(
  deps: ServiceDeps,
  selfKey: string,
  narrative: string,
  version: number,
): SelfProfile | null {
  return createSelfRepository(deps.db).profile.setNarrative(
    selfKey,
    clampText(narrative, SELF_NARRATIVE_MAX_CHARS),
    Math.max(1, Math.floor(version)),
  );
}
