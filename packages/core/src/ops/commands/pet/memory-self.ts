import { ApiError } from '@wbfm/shared/errors';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createMemoryService } from '../../../memory/memory-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { listSelfDesires } from '../../../self/self-desire';
import { resolveSelfKey } from '../../../self/self-key';
import { getSelfOverview } from '../../../self/self-panel';
import {
  ensureSelfProfile,
  getSelfProfile,
  updateSelfProfile,
  type SelfProfileUpdateInput,
} from '../../../self/self-profile';
import { diffFields, fail, fromError, num, str, strList, type Args } from '../automation/shared';

/** v7.62：记忆统计/整理 + 她的自我（状态/心愿/档案更新；reflect/awaken/reset 仍不开放） */

const PROFILE_KEYS = ['displayName', 'selfReference', 'origin', 'traits', 'likes', 'dislikes', 'boundaries'] as const;

function pickProfile(profile: {
  displayName: string;
  selfReference?: string | null;
  origin?: string | null;
  traits?: string[];
  likes?: string[];
  dislikes?: string[];
  boundaries?: string[];
}) {
  return {
    displayName: profile.displayName,
    selfReference: profile.selfReference ?? null,
    origin: profile.origin ?? null,
    traits: profile.traits ?? [],
    likes: profile.likes ?? [],
    dislikes: profile.dislikes ?? [],
    boundaries: profile.boundaries ?? [],
  };
}

export function runMemoryStatsRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  try {
    const stats = createMemoryService(deps).getStats();
    return { ok: true, commandId, card: 'describe', data: { stats } };
  } catch (error) {
    return { ...fromError(commandId, error), card: 'describe' };
  }
}

function parseConsolidateLimit(args: Args): number | undefined {
  const limit = num(args, 'limit');
  if (limit === undefined) return undefined;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw ApiError.validation('limit 必须是 1–200 的整数');
  }
  return limit;
}

export function previewMemoryConsolidate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const limit = parseConsolidateLimit(args);
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'consolidate',
        entity: 'memory',
        summary: '将执行一次记忆整理（同义主体归一、重复内容归档、悬空边清理；不清空记忆库）',
        effects: { limit: limit ?? null },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runMemoryConsolidate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const limit = parseConsolidateLimit(args);
    const summary = createMemoryService(deps).consolidate(limit !== undefined ? { limit } : {});
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { summary, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runSelfStatusRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  try {
    const overview = getSelfOverview(deps);
    const profile = overview.profile;
    return {
      ok: true,
      commandId,
      card: 'describe',
      data: {
        profile: {
          id: profile.id,
          status: profile.status,
          ...pickProfile(profile),
        },
        counts: overview.counts,
        settings: overview.settings,
        temporal: overview.temporal,
      },
    };
  } catch (error) {
    return { ...fromError(commandId, error), card: 'describe' };
  }
}

export function runSelfDesiresRead(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const status = str(args, 'status');
    if (status !== undefined && !['open', 'pursuing', 'satisfied', 'dropped', 'expired'].includes(status)) {
      throw ApiError.validation('status 必须是 open/pursuing/satisfied/dropped/expired 之一');
    }
    const rawLimit = num(args, 'limit') ?? 20;
    const limit = Math.min(Math.max(Math.floor(rawLimit), 1), 50);
    const desires = listSelfDesires(deps, {
      ...(status ? { status: status as never } : {}),
      limit,
    });
    const items = desires.map((desire) => ({
      id: desire.id,
      kind: desire.kind,
      content: desire.content,
      intensity: desire.intensity,
      status: desire.status,
      source: desire.source,
      expiresAt: desire.expiresAt,
      createdAt: desire.createdAt,
    }));
    return { ok: true, commandId, card: 'list', data: { items, total: items.length } };
  } catch (error) {
    return { ...fromError(commandId, error), card: 'list' };
  }
}

function buildProfileInput(args: Args): SelfProfileUpdateInput {
  const input: SelfProfileUpdateInput = {};
  if (str(args, 'displayName') !== undefined) {
    const displayName = str(args, 'displayName')!.trim();
    if (!displayName) throw ApiError.validation('displayName 不能为空');
    input.displayName = displayName;
  }
  if (str(args, 'selfReference') !== undefined) {
    const value = str(args, 'selfReference')!;
    input.selfReference = value === '' ? null : value;
  }
  if (str(args, 'origin') !== undefined) {
    const value = str(args, 'origin')!;
    input.origin = value === '' ? null : value;
  }
  if (strList(args, 'traits') !== undefined) input.traits = strList(args, 'traits');
  if (strList(args, 'likes') !== undefined) input.likes = strList(args, 'likes');
  if (strList(args, 'dislikes') !== undefined) input.dislikes = strList(args, 'dislikes');
  if (strList(args, 'boundaries') !== undefined) input.boundaries = strList(args, 'boundaries');
  if (Object.keys(input).length === 0) throw ApiError.validation('至少提供一个更新字段');
  return input;
}

export function previewSelfProfileUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const input = buildProfileInput(args);
    const existing = getSelfProfile(deps);
    const before: Record<string, unknown> = existing
      ? pickProfile(existing)
      : { displayName: null, selfReference: null, origin: null, traits: [], likes: [], dislikes: [], boundaries: [] };
    const changes = diffFields(before, { ...before, ...input }, PROFILE_KEYS.filter((key) => input[key] !== undefined));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'self_profile',
        summary: changes.length > 0 ? `将更新她的自我档案：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runSelfProfileUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const input = buildProfileInput(args);
    const selfKey = resolveSelfKey(deps);
    ensureSelfProfile(deps, { selfKey });
    const updated = updateSelfProfile(deps, selfKey, input);
    if (!updated) return fail(commandId, 'self_profile_not_found', ['先调用 wbfm_explain 并传 commandId="self.status" 初始化自我档案']);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        profile: pickProfile(updated),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
