import { createEventTriggerRepository, createInstalledEventScriptRepository } from '@wbfm/database';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { bool, fail, fromError, str, type Args } from '../automation/shared';

/** v7.63：短语触发器与能力包事件剧本（只读列表 + 启停写命令） */

function readFail(commandId: string, reason: string, nextActions: string[], card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card };
}

export function runTriggerListRead(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const assistantId = str(args, 'assistantId')?.trim();
  const items = createEventTriggerRepository(deps.db)
    .list(assistantId || undefined)
    .slice(0, 100)
    .map((trigger) => ({
      id: trigger.id,
      assistantId: trigger.assistantId,
      eventId: trigger.eventId,
      phrases: trigger.phrases,
      enabled: trigger.enabled,
      cooldownMs: trigger.cooldownMs,
      startHour: trigger.startHour,
      endHour: trigger.endHour,
      maxPerDay: trigger.maxPerDay,
      minIntimacy: trigger.minIntimacy,
      updatedAt: trigger.updatedAt,
    }));
  return { ok: true, commandId, card: 'list', data: { items, total: items.length } };
}

function scriptPhrases(definitionJson: string): string[] {
  try {
    const parsed = JSON.parse(definitionJson) as { trigger?: { phrases?: unknown } };
    const phrases = parsed?.trigger?.phrases;
    return Array.isArray(phrases)
      ? phrases.filter((item): item is string => typeof item === 'string').slice(0, 20)
      : [];
  } catch {
    return [];
  }
}

export function runEventScriptListRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const items = createInstalledEventScriptRepository(deps.db)
    .listAll()
    .slice(0, 100)
    .map((row) => ({
      id: row.id,
      name: row.name,
      packId: row.packId,
      enabled: row.enabled,
      phrases: scriptPhrases(row.definitionJson),
      createdAt: row.createdAt,
    }));
  return { ok: true, commandId, card: 'list', data: { items, total: items.length } };
}

export function previewTriggerSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const triggerId = str(args, 'triggerId') ?? '';
  const existing = createEventTriggerRepository(deps.db).findById(triggerId);
  if (!existing) {
    return fail(commandId, 'trigger_not_found', ['先调用 wbfm_explain 并传 commandId="trigger.list" 获取触发器 id']);
  }
  const enabled = bool(args, 'enabled') === true;
  const changed = existing.enabled !== enabled;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'update',
      entity: 'event_trigger',
      targetId: triggerId,
      summary: changed
        ? `将${enabled ? '启用' : '停用'}短语触发器（${existing.eventId}: ${existing.phrases.slice(0, 3).join('、')}）`
        : `触发器已是${enabled ? '启用' : '停用'}状态（执行将不修改任何内容）`,
      changes: changed ? [{ field: 'enabled', before: existing.enabled, after: enabled }] : [],
      risk: 'write',
    },
  };
}

export function runTriggerSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const triggerId = str(args, 'triggerId') ?? '';
    const enabled = bool(args, 'enabled') === true;
    const repo = createEventTriggerRepository(deps.db);
    const before = repo.findById(triggerId);
    if (!before) {
      return fail(commandId, 'trigger_not_found', ['先调用 wbfm_explain 并传 commandId="trigger.list" 获取触发器 id']);
    }
    const updated = repo.update(triggerId, { enabled });
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        trigger: { id: triggerId, eventId: updated?.eventId ?? before.eventId, enabled: updated?.enabled ?? enabled },
        changes: before.enabled !== enabled ? [{ field: 'enabled', before: before.enabled, after: enabled }] : [],
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewEventScriptSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const scriptId = str(args, 'scriptId') ?? '';
  const existing = createInstalledEventScriptRepository(deps.db).get(scriptId);
  if (!existing) {
    return readFail(commandId, 'event_script_not_found', ['先调用 wbfm_explain 并传 commandId="script.list" 获取事件剧本 id'], 'preview');
  }
  const enabled = bool(args, 'enabled') === true;
  const changed = existing.enabled !== enabled;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'update',
      entity: 'event_script',
      targetId: scriptId,
      summary: changed
        ? `将${enabled ? '启用' : '停用'}事件剧本「${existing.name}」`
        : `事件剧本「${existing.name}」已是目标状态（执行将不修改任何内容）`,
      changes: changed ? [{ field: 'enabled', before: existing.enabled, after: enabled }] : [],
      risk: 'write',
    },
  };
}

export function runEventScriptSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const scriptId = str(args, 'scriptId') ?? '';
    const enabled = bool(args, 'enabled') === true;
    const repo = createInstalledEventScriptRepository(deps.db);
    const before = repo.get(scriptId);
    if (!before) {
      return fail(commandId, 'event_script_not_found', ['先调用 wbfm_explain 并传 commandId="script.list" 获取事件剧本 id']);
    }
    repo.setEnabled(scriptId, enabled);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        script: { id: scriptId, name: before.name, packId: before.packId, enabled },
        changes: before.enabled !== enabled ? [{ field: 'enabled', before: before.enabled, after: enabled }] : [],
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
