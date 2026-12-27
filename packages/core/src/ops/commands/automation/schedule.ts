import { createAssistantRepository, createScheduledTaskRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { scheduledTaskCreateSchema, scheduledTaskUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { computeNextRunMs, isSupportedTimezone } from '../../../scheduler/next-run';
import { createSchedulesService } from '../../../scheduler/schedules-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { bool, diffFields, fail, fromError, num, parseWith, str, type Args } from './shared';

/** v7.61：schedule.create / update / set-enabled / remove（复用 schedules 服务与校验） */

const NOT_FOUND_NEXT = ['先调用 wbfm_explain 并传 commandId="schedule.list" 获取日程 id'];

function repo(deps: ServiceDeps) {
  return createScheduledTaskRepository(deps.db, { computeNextRunMs });
}

function scheduleView(task: {
  id: string;
  assistantId: string;
  kind: string;
  hour: number;
  minute: number;
  weekday: number | null;
  atDate: string | null;
  timezone: string;
  text: string;
  enabled: boolean;
  nextRunAt: string;
  lastFiredAt: string | null;
}) {
  return {
    id: task.id,
    assistantId: task.assistantId,
    kind: task.kind,
    hour: task.hour,
    minute: task.minute,
    weekday: task.weekday,
    atDate: task.atDate,
    timezone: task.timezone,
    text: task.text,
    enabled: task.enabled,
    nextRunAt: task.nextRunAt,
    lastFiredAt: task.lastFiredAt,
  };
}

function buildCreateInput(args: Args) {
  const weekday = num(args, 'weekday');
  const atDate = str(args, 'atDate');
  return parseWith(scheduledTaskCreateSchema, {
    assistantId: str(args, 'assistantId') ?? '',
    kind: str(args, 'kind') ?? '',
    hour: num(args, 'hour'),
    minute: num(args, 'minute'),
    ...(weekday !== undefined ? { weekday } : {}),
    ...(atDate !== undefined ? { atDate } : {}),
    timezone: str(args, 'timezone') ?? 'Asia/Shanghai',
    text: str(args, 'text') ?? '',
  });
}

export function previewScheduleCreate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const input = buildCreateInput(args);
    if (!createAssistantRepository(deps.db).findById(input.assistantId)) {
      throw ApiError.validation(`助手不存在：${input.assistantId}`);
    }
    if (!isSupportedTimezone(input.timezone)) throw ApiError.validation('暂仅支持 Asia/Shanghai 时区');
    const nextMs = computeNextRunMs(input, Date.now());
    if (nextMs === null) throw ApiError.validation('提醒时间已过期，请选择未来的时间');
    const nextRunAt = new Date(nextMs).toISOString();
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'create',
        entity: 'schedule',
        summary: `将为助手创建${input.kind === 'once' ? '单次' : input.kind === 'daily' ? '每日' : '每周'}提醒「${input.text}」（下次触发 ${nextRunAt}）`,
        effects: { ...scheduleView({ ...input, id: '(new)', enabled: true, nextRunAt, lastFiredAt: null, weekday: input.weekday ?? null, atDate: input.atDate ?? null }) },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runScheduleCreate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const input = buildCreateInput(args);
    const created = createSchedulesService(deps).create(input);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { schedule: scheduleView(created), actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function buildUpdatePatch(args: Args) {
  const patch: Record<string, unknown> = {};
  const hour = num(args, 'hour');
  const minute = num(args, 'minute');
  const weekday = num(args, 'weekday');
  const atDate = str(args, 'atDate');
  const text = str(args, 'text');
  const enabled = bool(args, 'enabled');
  if (hour !== undefined) patch.hour = hour;
  if (minute !== undefined) patch.minute = minute;
  if (weekday !== undefined) patch.weekday = weekday;
  if (atDate !== undefined) patch.atDate = atDate;
  if (text !== undefined) patch.text = text;
  if (enabled !== undefined) patch.enabled = enabled;
  return parseWith(scheduledTaskUpdateSchema, patch);
}

export function previewScheduleUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const scheduleId = str(args, 'scheduleId') ?? '';
    const existing = repo(deps).findById(scheduleId);
    if (!existing) return fail(commandId, 'schedule_not_found', NOT_FOUND_NEXT);
    const patch = buildUpdatePatch(args);
    const before: Record<string, unknown> = {
      hour: existing.hour,
      minute: existing.minute,
      weekday: existing.weekday,
      atDate: existing.atDate,
      text: existing.text,
      enabled: existing.enabled,
    };
    const changes = diffFields(before, { ...before, ...patch }, Object.keys(patch));
    if (patch.hour !== undefined || patch.minute !== undefined || patch.weekday !== undefined || patch.atDate !== undefined) {
      const nextMs = computeNextRunMs(
        {
          kind: existing.kind,
          hour: patch.hour ?? existing.hour,
          minute: patch.minute ?? existing.minute,
          weekday: patch.weekday !== undefined ? patch.weekday : existing.weekday,
          atDate: patch.atDate !== undefined ? patch.atDate : existing.atDate,
          timezone: existing.timezone,
        },
        Date.now(),
      );
      if (nextMs === null) throw ApiError.validation('提醒时间已过期，请选择未来的时间');
    }
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'schedule',
        targetId: scheduleId,
        summary: changes.length > 0 ? `将更新提醒「${existing.text}」的 ${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runScheduleUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const scheduleId = str(args, 'scheduleId') ?? '';
    const patch = buildUpdatePatch(args);
    const updated = createSchedulesService(deps).update(scheduleId, patch);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { schedule: scheduleView(updated), actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewScheduleSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const scheduleId = str(args, 'scheduleId') ?? '';
  const existing = repo(deps).findById(scheduleId);
  if (!existing) return fail(commandId, 'schedule_not_found', NOT_FOUND_NEXT);
  const enabled = bool(args, 'enabled') === true;
  const changed = existing.enabled !== enabled;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'update',
      entity: 'schedule',
      targetId: scheduleId,
      summary: changed
        ? `将${enabled ? '启用' : '停用'}提醒「${existing.text}」`
        : `提醒「${existing.text}」已是${enabled ? '启用' : '停用'}状态（执行将不修改任何内容）`,
      changes: changed ? [{ field: 'enabled', before: existing.enabled, after: enabled }] : [],
      risk: 'write',
    },
  };
}

export function runScheduleSetEnabled(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const scheduleId = str(args, 'scheduleId') ?? '';
    const enabled = bool(args, 'enabled') === true;
    const before = repo(deps).findById(scheduleId);
    if (!before) return fail(commandId, 'schedule_not_found', NOT_FOUND_NEXT);
    const updated = createSchedulesService(deps).setEnabled(scheduleId, enabled);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        schedule: scheduleView(updated),
        changes: before.enabled !== updated.enabled ? [{ field: 'enabled', before: before.enabled, after: updated.enabled }] : [],
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewScheduleRemove(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const scheduleId = str(args, 'scheduleId') ?? '';
  const existing = repo(deps).findById(scheduleId);
  if (!existing) return fail(commandId, 'schedule_not_found', NOT_FOUND_NEXT);
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'remove',
      entity: 'schedule',
      targetId: scheduleId,
      summary: `将删除提醒「${existing.text}」（${existing.kind} ${existing.hour}:${String(existing.minute).padStart(2, '0')}）`,
      effects: { assistantId: existing.assistantId, kind: existing.kind, text: existing.text, nextRunAt: existing.nextRunAt },
      risk: 'write',
    },
  };
}

export function runScheduleRemove(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const scheduleId = str(args, 'scheduleId') ?? '';
    createSchedulesService(deps).delete(scheduleId);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { scheduleId, removed: true, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

/** v7.61：task.stop-all —— 急停全部活跃运行（复用 taskRunner 窄端口） */
export function previewStopAllTasks(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  if (!deps.taskRunner) return fail(commandId, 'task_runner_unavailable', ['当前环境未启用任务运行器']);
  const activeIds = deps.taskRunner.activeRunIds();
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'stop-all',
      entity: 'task_run',
      summary: activeIds.length > 0 ? `将急停全部 ${activeIds.length} 个活跃运行` : '当前没有活跃运行（执行将不修改任何内容）',
      effects: { activeRunIds: activeIds },
      risk: 'write',
    },
  };
}

export function runStopAllTasks(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  try {
    if (!deps.taskRunner) return fail(commandId, 'task_runner_unavailable', ['当前环境未启用任务运行器']);
    const activeIds = deps.taskRunner.activeRunIds();
    let stopped = 0;
    for (const runId of activeIds) {
      if (deps.taskRunner.stop(runId)) stopped += 1;
    }
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { stopped, activeRunIds: activeIds, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
