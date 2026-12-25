import { runSchedulerTick } from '@wbfm/core/scheduler';
import { runMemoryWorkspaceDream } from '@wbfm/core/workspace';
import { getMeta } from '@wbfm/database';
import {
  MEMORY_EVENT_RETENTION_DEFAULT_DAYS,
  MEMORY_CONSOLIDATE_INTERVAL_MS,
  MEMORY_WORKSPACE_DREAM_INTERVAL_MS,
  MEMORY_WORKSPACE_DREAM_LAST_AT_META_KEY,
} from '@wbfm/shared/constants';
import { isScheduledAgentTask } from '@wbfm/shared/schemas';
import type { ServiceContainer } from './container-types';
import { startScheduledAgentTask } from './scheduled-agent';
import { ensurePetScriptServerTick, resetPetScriptServerTickForTest } from '@/features/avatar/script/generation';

/**
 * v2.13 M4：服务端常驻调度（10s，单进程单例）。
 * - 只接管 agent_task；普通提醒 / follow_up 仍由渲染进程 tick 投递，避免双端抢标记导致丢失；
 * - 保留关系检查点与里程碑扫描副作用，避免行为回退；
 * - 进程退出即停止，不做开机自启 / 系统服务。
 */

const INTERVAL_MS = 10_000;
const HOLDER_KEY = '__WBFM_SERVER_SCHEDULER__';
const ROLLUP_HOLDER_KEY = '__WBFM_MEMORY_EVENT_ROLLUP__';
const ROLLUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CONSOLIDATE_HOLDER_KEY = '__WBFM_MEMORY_CONSOLIDATE__';
const DREAM_HOLDER_KEY = '__WBFM_MEMORY_WORKSPACE_DREAM__';
const REVIEW_HOLDER_KEY = '__WBFM_MEMORY_WORKSPACE_REVIEWS__';
const REVIEW_INTERVAL_MS = 60 * 60 * 1000;

interface SchedulerHolder {
  [HOLDER_KEY]?: ReturnType<typeof setInterval>;
  [ROLLUP_HOLDER_KEY]?: ReturnType<typeof setInterval>;
  [CONSOLIDATE_HOLDER_KEY]?: ReturnType<typeof setInterval>;
  [DREAM_HOLDER_KEY]?: ReturnType<typeof setInterval>;
  [REVIEW_HOLDER_KEY]?: ReturnType<typeof setInterval>;
}

/**
 * v2.28 P1：记忆审计轮转（启动后异步一次 + 每 24h，单飞）。
 * 保留期读现有 settings；失败只告警，不阻塞启动与接口。
 */
function runMemoryEventRollupTick(services: ServiceContainer): void {
  try {
    const retentionDays =
      services.settings.get().memoryEventRetentionDays ?? MEMORY_EVENT_RETENTION_DEFAULT_DAYS;
    services.memories.runEventRollup({ retentionDays });
  } catch (error) {
    console.warn('[memory] 审计轮转失败', error);
  }
}

function ensureMemoryEventRollup(services: ServiceContainer, holder: SchedulerHolder): void {
  if (holder[ROLLUP_HOLDER_KEY]) return;
  const boot = setTimeout(() => runMemoryEventRollupTick(services), 0);
  (boot as { unref?: () => void }).unref?.();
  const timer = setInterval(() => runMemoryEventRollupTick(services), ROLLUP_INTERVAL_MS);
  (timer as { unref?: () => void }).unref?.();
  holder[ROLLUP_HOLDER_KEY] = timer;
}

/**
 * v2.31 P1：记忆空闲整理（启动后异步一次 + 每 24h，单飞）。
 * 距上次整理不足 24h 时跳过，避免频繁重启反复扫描；失败只告警。
 */
function runMemoryConsolidateTick(services: ServiceContainer): void {
  try {
    const last = services.memories.getStats().lastConsolidate?.at;
    if (last && Date.now() - Date.parse(last) < MEMORY_CONSOLIDATE_INTERVAL_MS) return;
    const summary = services.memories.consolidate();
    if (summary.archived + summary.mergedSubjects + summary.edgesRemoved > 0) {
      console.info(
        `[memory] 整理完成：扫描 ${summary.scanned}，归档 ${summary.archived}，合并主体 ${summary.mergedSubjects}，清理边 ${summary.edgesRemoved}`,
      );
    }
  } catch (error) {
    console.warn('[memory] 整理失败', error);
  }
}

function ensureMemoryConsolidate(services: ServiceContainer, holder: SchedulerHolder): void {
  if (holder[CONSOLIDATE_HOLDER_KEY]) return;
  const boot = setTimeout(() => runMemoryConsolidateTick(services), 0);
  (boot as { unref?: () => void }).unref?.();
  const timer = setInterval(() => runMemoryConsolidateTick(services), MEMORY_CONSOLIDATE_INTERVAL_MS);
  (timer as { unref?: () => void }).unref?.();
  holder[CONSOLIDATE_HOLDER_KEY] = timer;
}

/**
 * v5.3：工作区 dreaming（启动后异步一次 + 每 24h，单飞）。
 * 关闭开关或距上次不足 24h 时跳过；失败只告警。
 */
function runMemoryWorkspaceDreamTick(services: ServiceContainer): void {
  try {
    if (services.settings.get().memoryWorkspaceDreamingEnabled === false) return;
    const last = getMeta(services.db, MEMORY_WORKSPACE_DREAM_LAST_AT_META_KEY);
    if (last && Date.now() - Date.parse(last) < MEMORY_WORKSPACE_DREAM_INTERVAL_MS) return;
    void runMemoryWorkspaceDream({ db: services.db, cipher: services.cipher }).catch((error) =>
      console.warn('[memory] 工作区整理失败', error),
    );
  } catch (error) {
    console.warn('[memory] 工作区整理调度失败', error);
  }
}

function ensureMemoryWorkspaceDream(services: ServiceContainer, holder: SchedulerHolder): void {
  if (holder[DREAM_HOLDER_KEY]) return;
  const boot = setTimeout(() => runMemoryWorkspaceDreamTick(services), 0);
  (boot as { unref?: () => void }).unref?.();
  const timer = setInterval(
    () => runMemoryWorkspaceDreamTick(services),
    MEMORY_WORKSPACE_DREAM_INTERVAL_MS,
  );
  (timer as { unref?: () => void }).unref?.();
  holder[DREAM_HOLDER_KEY] = timer;
}

/**
 * v5.3：工作区复核到期处理（启动后异步一次 + 每小时，单飞）。
 * 到期的 correct/promote 按置信度自动通过，其余标记 expired；失败只告警。
 */
function ensureMemoryWorkspaceReviews(services: ServiceContainer, holder: SchedulerHolder): void {
  if (holder[REVIEW_HOLDER_KEY]) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      for (const assistant of services.assistants.list()) {
        await services.memoryWorkspace.expireReviews(assistant.id);
      }
    })()
      .catch((error: unknown) => console.warn('[memory] 工作区复核到期处理失败', error))
      .finally(() => {
        running = false;
      });
  };
  const boot = setTimeout(tick, 0);
  (boot as { unref?: () => void }).unref?.();
  const timer = setInterval(tick, REVIEW_INTERVAL_MS);
  (timer as { unref?: () => void }).unref?.();
  holder[REVIEW_HOLDER_KEY] = timer;
}

export async function runServerSchedulerTick(services: ServiceContainer): Promise<number> {
  services.orchestrator.runRelationshipCheckpoint();
  services.relationshipMilestones.evaluateAll();
  return runSchedulerTick({
    listDue: (nowMs) =>
      services.schedules.listDue(nowMs).filter((task) => isScheduledAgentTask(task.payload)),
    markFired: (id, nowMs) => services.schedules.markFired(id, nowMs),
    deliver: (due) => {
      const task = services.schedules.get(due.id);
      void startScheduledAgentTask(services, task, due.scheduledAt).catch((error) =>
        console.warn('[scheduler] agent_task 启动失败', error),
      );
    },
    onWarn: (code, detail) => console.warn(`[scheduler] ${code}`, detail),
  });
}

/** 启动服务端调度；globalThis 防 Next 热重载重复注册 */
export function ensureServerScheduler(services: ServiceContainer): void {
  const holder = globalThis as SchedulerHolder;
  if (holder[HOLDER_KEY]) return;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void runServerSchedulerTick(services)
      // tick 内任一依赖抛错都不能变成未处理拒绝（Node 会直接退出进程）
      .catch((error: unknown) => {
        console.warn('[scheduler] tick 失败', error);
      })
      .finally(() => {
        running = false;
      });
  }, INTERVAL_MS);
  (timer as { unref?: () => void }).unref?.();
  holder[HOLDER_KEY] = timer;
  // v6.0 M5：每日剧场心跳（桌宠关闭也能按期生成；未开启/未到期/勿扰时零副作用）
  ensurePetScriptServerTick(() => services);
  ensureMemoryEventRollup(services, holder);
  ensureMemoryConsolidate(services, holder);
  ensureMemoryWorkspaceDream(services, holder);
  ensureMemoryWorkspaceReviews(services, holder);
  // v5.4：启动时裁剪工作区版本与事件；失败只告警
  const retentionBoot = setTimeout(() => {
    try {
      for (const assistant of services.assistants.list()) {
        services.memoryWorkspace.pruneRetention(assistant.id);
      }
    } catch (error) {
      console.warn('[memory] 工作区保留裁剪失败', error);
    }
  }, 0);
  (retentionBoot as { unref?: () => void }).unref?.();
}

/**
 * 仅供 E2E 数据重置：停掉全部常驻定时器并释放 globalThis 占位。
 * 容器会被重建，旧定时器仍闭包旧库（已 close）会持续报错，必须在删库前停掉；
 * 重建后 getServices 会重新注册。
 */
export function stopServerScheduler(): void {
  // v6.0 M5：剧场心跳闭包旧库，重建前同样要停
  resetPetScriptServerTickForTest();
  const holder = globalThis as SchedulerHolder;
  for (const key of [
    HOLDER_KEY,
    ROLLUP_HOLDER_KEY,
    CONSOLIDATE_HOLDER_KEY,
    DREAM_HOLDER_KEY,
    REVIEW_HOLDER_KEY,
  ] as const) {
    const timer = holder[key];
    if (timer) clearInterval(timer);
    delete holder[key];
  }
}
