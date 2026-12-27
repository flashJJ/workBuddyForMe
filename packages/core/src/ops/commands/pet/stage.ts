import { createStageSceneRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  BUILTIN_BACKGROUND_IDS,
  DEFAULT_BACKGROUND_SETTINGS,
  DEFAULT_STAGE_PREFERENCES,
  settingsUpdateSchema,
} from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { createSettingsService } from '../../../services/settings';
import { diffFields, fromError, num, parseWith, str, type Args } from '../automation/shared';

/** v7.62：舞台场景/背景与舞台偏好（设置写入复用 settingsUpdateSchema） */

const SCOPE_KEYS = ['main', 'stage', 'pet'] as const;

type BackgroundRecord = Record<string, Record<string, unknown>>;

function currentBackground(deps: ServiceDeps): BackgroundRecord {
  const settings = createSettingsService(deps).get() as AppSettings;
  const stored = (settings.background ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const merged: BackgroundRecord = {};
  for (const scope of SCOPE_KEYS) {
    merged[scope] = {
      ...(DEFAULT_BACKGROUND_SETTINGS[scope] as unknown as Record<string, unknown>),
      ...(stored[scope] ?? {}),
    };
  }
  return merged;
}

export function runStageSceneListRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const items = createStageSceneRepository(deps.db)
    .list()
    .map((scene) => ({
      id: scene.id,
      name: scene.name,
      isBuiltin: scene.isBuiltin,
      background: scene.payload.background,
      updatedAt: scene.updatedAt,
    }));
  return { ok: true, commandId, card: 'list', data: { items, total: items.length } };
}

export function runBackgroundListRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  return {
    ok: true,
    commandId,
    card: 'list',
    data: { current: currentBackground(deps), builtinIds: BUILTIN_BACKGROUND_IDS },
  };
}

function buildBackgroundPatch(args: Args): { scope: (typeof SCOPE_KEYS)[number]; config: Record<string, unknown> } {
  const scopeRaw = str(args, 'scope') ?? '';
  if (!(SCOPE_KEYS as readonly string[]).includes(scopeRaw)) {
    throw ApiError.validation('scope 必须是 main / stage / pet 之一');
  }
  const scope = scopeRaw as (typeof SCOPE_KEYS)[number];
  const entry: Record<string, unknown> = {
    source: { kind: str(args, 'sourceKind') ?? '', id: str(args, 'sourceId') ?? '' },
  };
  if (str(args, 'fit') !== undefined) entry.fit = str(args, 'fit');
  if (num(args, 'dim') !== undefined) entry.dim = num(args, 'dim');
  if (num(args, 'blur') !== undefined) entry.blur = num(args, 'blur');
  if (str(args, 'mode') !== undefined) {
    if (scope !== 'main') throw ApiError.validation('仅 main 作用域支持 mode');
    entry.mode = str(args, 'mode');
  }
  const parsed = parseWith(settingsUpdateSchema, { background: { [scope]: entry } }) as {
    background: Record<string, Record<string, unknown>>;
  };
  return { scope, config: parsed.background[scope]! };
}

export function previewBackgroundSet(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const { scope, config } = buildBackgroundPatch(args);
    const before = currentBackground(deps)[scope] ?? {};
    const changes = diffFields(before, { ...before, ...config }, Object.keys(config)).map((item) => ({
      field: `background.${scope}.${item.field}`,
      before: item.before,
      after: item.after,
    }));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'background',
        targetId: scope,
        summary: changes.length > 0 ? `将更新 ${scope} 背景设置：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runBackgroundSet(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const { scope, config } = buildBackgroundPatch(args);
    const service = createSettingsService(deps);
    service.update({ background: { [scope]: config } } as never);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        scope,
        background: currentBackground(deps),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function currentStagePreferences(deps: ServiceDeps): Record<string, unknown> {
  const settings = createSettingsService(deps).get() as AppSettings;
  return {
    ...(DEFAULT_STAGE_PREFERENCES as unknown as Record<string, unknown>),
    ...((settings.stagePreferences ?? {}) as unknown as Record<string, unknown>),
  };
}

function buildStagePreferencesPatch(args: Args): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (str(args, 'camera') !== undefined) {
    const camera = str(args, 'camera')!;
    patch.camera = camera === '' ? null : camera;
  }
  if (str(args, 'lighting') !== undefined) {
    const lighting = str(args, 'lighting')!;
    patch.lighting = lighting === '' ? null : lighting;
  }
  if (str(args, 'outfit') !== undefined) patch.outfit = str(args, 'outfit');
  if (Object.keys(patch).length === 0) throw ApiError.validation('camera / lighting / outfit 至少提供一个');
  const parsed = parseWith(settingsUpdateSchema, { stagePreferences: patch }) as {
    stagePreferences: Record<string, unknown>;
  };
  return parsed.stagePreferences;
}

export function previewStagePreferences(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const patch = buildStagePreferencesPatch(args);
    const before = currentStagePreferences(deps);
    const changes = diffFields(before, { ...before, ...patch }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'stage_preferences',
        summary: changes.length > 0 ? `将更新舞台偏好：${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runStagePreferences(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const patch = buildStagePreferencesPatch(args);
    createSettingsService(deps).update({ stagePreferences: patch } as never);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { stagePreferences: currentStagePreferences(deps), actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
