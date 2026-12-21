import { createSelfRepository, createSettingsRepository } from '@wbfm/database';
import {
  createDefaultCharacterBible,
  mergeCharacterBible,
  petLifeBibleKey,
  sanitizeCharacterBible,
  type CharacterBible,
  type CharacterBiblePatch,
  type CharacterBibleSeed,
} from '@wbfm/shared/pet-life';
import type { ServiceDeps } from '../../services/base/deps';
import { resolveSelfKey } from '../self-key';

/** v7.12 角色圣经服务：settings_kv 持久化（pet-life.bible.<selfKey>），无 schema 迁移。 */
export interface CharacterBibleView {
  bible: CharacterBible;
  defaulted: boolean;
}

function seedFor(deps: ServiceDeps, selfKey: string): CharacterBibleSeed {
  const profile = createSelfRepository(deps.db).profile.find(selfKey);
  if (!profile) return {};
  return {
    displayName: profile.displayName,
    selfReference: profile.selfReference,
    origin: profile.origin,
    traits: profile.traits,
    likes: profile.likes,
    dislikes: profile.dislikes,
    boundaries: profile.boundaries,
  };
}

function defaultBible(deps: ServiceDeps, selfKey: string): CharacterBible {
  return createDefaultCharacterBible(selfKey, seedFor(deps, selfKey));
}

export function getCharacterBible(
  deps: ServiceDeps,
  options: { selfKey?: string } = {},
): CharacterBibleView {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const fallback = defaultBible(deps, selfKey);
  const stored = createSettingsRepository(deps.db).getJson<unknown>(petLifeBibleKey(selfKey), null);
  if (stored === null) return { bible: fallback, defaulted: true };
  const bible = sanitizeCharacterBible(stored, fallback);
  return { bible, defaulted: bible.source === 'default' };
}

export function updateCharacterBible(
  deps: ServiceDeps,
  patch: CharacterBiblePatch,
  options: { selfKey?: string } = {},
): CharacterBibleView {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const current = getCharacterBible(deps, { selfKey }).bible;
  const next = mergeCharacterBible(current, patch);
  createSettingsRepository(deps.db).setJson(petLifeBibleKey(selfKey), next);
  return { bible: next, defaulted: false };
}

export function resetCharacterBible(
  deps: ServiceDeps,
  options: { selfKey?: string } = {},
): CharacterBibleView {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  createSettingsRepository(deps.db).setJson(petLifeBibleKey(selfKey), null);
  return { bible: defaultBible(deps, selfKey), defaulted: true };
}
