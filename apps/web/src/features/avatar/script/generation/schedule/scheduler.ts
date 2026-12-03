import type {
  PetScriptManualBlock,
  PetScriptScheduleSummary,
  PetScriptStatusView,
  PetScriptTickResult,
} from '@wbfm/shared/schemas';
import {
  describeAutoSchedule,
  isQuietHour,
  isScheduleDue,
  markScheduleRun,
  resolveScheduleState,
  scheduleSummary,
  setScheduleEnabled,
  setSchedulePerDay,
  setScheduleWindowHour,
  type PetScriptScheduleStore,
  type QuietHours,
} from './schedule';
import type { PetScriptGenerator } from '../service';
import { localDateKey } from '../state';
import { recordGenerationOutcome } from '../quality/outcomes';

/**
 * P8.5：定时入口（薄壳）。
 *
 * 不持有定时器：客户端每小时心跳调用 tick，服务端用持久化的「今日次数 + 上次时间」判到期。
 * 到期 → 先记一次运行再调用生成器；未到期/关闭直接返回当前视图，零副作用。
 */

export interface PetScriptSchedulerDeps {
  generator: PetScriptGenerator;
  store: PetScriptScheduleStore;
  now?: () => Date;
  /** P8.7 打扰预算：勿扰时段内不生成（不消耗当日次数） */
  quietHours?: () => QuietHours | null;
  /** v6.1 T5.0c：对话模型可用性探测（设置页状态卡） */
  probeModel?: () => { ready: boolean; modelId: string | null };
}

export interface PetScriptScheduler {
  status(): PetScriptScheduleSummary;
  view(): PetScriptStatusView;
  setEnabled(enabled: boolean): PetScriptScheduleSummary;
  setPerDay(perDay: number): PetScriptScheduleSummary;
  setWindowHour(windowHour: number): PetScriptScheduleSummary;
  tick(): Promise<PetScriptTickResult>;
}

export function createPetScriptScheduler(deps: PetScriptSchedulerDeps): PetScriptScheduler {
  const now = deps.now ?? (() => new Date());

  function load() {
    return resolveScheduleState(deps.store.load(), localDateKey(now()));
  }

  function save(state: ReturnType<typeof load>): void {
    deps.store.save(state);
  }

  return {
    status: () => scheduleSummary(load()),
    view() {
      const view = deps.generator.list();
      const state = load();
      const usage = view.usage;
      const callsRemaining = Math.max(0, usage.callLimit - usage.calls);
      const tokensRemaining = Math.max(0, usage.tokenLimit - usage.tokens);
      const model = deps.probeModel?.() ?? { ready: true, modelId: null };
      const manualBlocked: PetScriptManualBlock | null = !model.ready
        ? 'model'
        : callsRemaining <= 0 || tokensRemaining <= 0
          ? 'daily-cap'
          : null;
      const auto = describeAutoSchedule(state, now(), deps.quietHours?.() ?? null);
      return {
        ...view,
        schedule: scheduleSummary(state),
        engine: {
          modelReady: model.ready,
          modelId: model.modelId,
          canGenerate: manualBlocked === null,
          manualBlocked,
          autoBlocked: auto.blocked,
          nextRunAt: auto.nextRunAt,
          callsRemaining,
          tokensRemaining,
        },
      };
    },
    setEnabled(enabled) {
      const next = setScheduleEnabled(load(), enabled);
      save(next);
      return scheduleSummary(next);
    },
    setPerDay(perDay) {
      const next = setSchedulePerDay(load(), perDay);
      save(next);
      return scheduleSummary(next);
    },
    setWindowHour(windowHour) {
      const next = setScheduleWindowHour(load(), windowHour);
      save(next);
      return scheduleSummary(next);
    },
    async tick() {
      const state = load();
      if (!state.enabled) {
        return {
          ...deps.generator.list(),
          schedule: scheduleSummary(state),
          triggered: false,
          reason: 'disabled',
          issues: [],
        };
      }
      if (isQuietHour(now().getHours(), deps.quietHours?.())) {
        return {
          ...deps.generator.list(),
          schedule: scheduleSummary(state),
          triggered: false,
          reason: 'quiet-hours',
          issues: [],
        };
      }
      if (!isScheduleDue(state, now())) {
        return {
          ...deps.generator.list(),
          schedule: scheduleSummary(state),
          triggered: false,
          reason: 'not-due',
          issues: [],
        };
      }

      // 先记一次运行再生成：并发/失败都不会在 30 分钟内重复触发
      const marked = markScheduleRun(state, now());
      save(marked);
      const result = await deps.generator.generate({ source: 'auto' });
      // v6.15 M3：只记真实触发的结果，供生成质量报告聚合
      recordGenerationOutcome({
        at: now().getTime(),
        reason: result.reason,
        issues: result.issues,
      });
      return {
        ...deps.generator.list(),
        schedule: scheduleSummary(marked),
        triggered: true,
        reason: result.reason,
        issues: result.issues,
      };
    },
  };
}
