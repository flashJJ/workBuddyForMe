/**
 * S3：prop sit/stand 的等待与失败映射。
 *
 * 控制器的入座序列是逐帧推进的，指令 Promise 必须等到 seated / 站起完成，
 * 否则 pet_perform 的下一步会在演员还没走到椅子时就执行。
 * 超时只负责回执与发起起身，不另建一套取消状态机。
 */
import type { PetPerformanceRejection } from '@wbfm/shared/schemas';

export interface SeatDirectiveController {
  sitAtProp?(id: string): { ok: boolean; reasons: string[] };
  standUp?(): void;
  /** 仅当前座椅 revision 未被新入座/起身/清场改变时起身。 */
  standUpIfRevision?(revision: number): boolean;
  seatDebug?: {
    weight?: unknown;
    sequence?: { phase?: unknown; failure?: unknown; revision?: unknown } | null;
  };
}

export type SeatDirectiveOutcome =
  | { ok: true }
  | { ok: false; reason: PetPerformanceRejection; detail: string; status?: 'rejected' | 'aborted' };

const SIT_TIMEOUT_MS = 15_000;
const STAND_TIMEOUT_MS = 3_000;
const POLL_MS = 80;
const STOOD_WEIGHT = 0.02;

function phaseOf(controller: SeatDirectiveController): string {
  const phase = controller.seatDebug?.sequence?.phase;
  return typeof phase === 'string' ? phase : 'idle';
}

function failureOf(controller: SeatDirectiveController): string | null {
  const failure = controller.seatDebug?.sequence?.failure;
  return typeof failure === 'string' ? failure : null;
}

function weightOf(controller: SeatDirectiveController): number {
  const weight = controller.seatDebug?.weight;
  return typeof weight === 'number' && Number.isFinite(weight) ? weight : 0;
}

function rejection(reason: PetPerformanceRejection, detail: string): SeatDirectiveOutcome {
  return { ok: false, reason, detail };
}

function cancelled(detail: string): SeatDirectiveOutcome {
  return { ok: false, reason: 'cancelled', detail, status: 'aborted' };
}

const TAKEOVER_FAILURES = new Set([
  'touch', 'user-drag', 'external-move', 'stop-move', 'sleep', 'behavior', 'stage-facing', 'chibi',
]);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startFailure(id: string, reasons: readonly string[]): SeatDirectiveOutcome {
  const reason = reasons[0] ?? 'sit-rejected';
  if (reason.includes('busy')) return rejection('busy', '已有入座/起身序列正在执行');
  if (reason.includes('not-mounted') || reason.includes('anchor-missing')) {
    return rejection('unknown_capability', `座椅 ${id} 尚未显示或没有入座锚点，请先 show 该道具`);
  }
  return rejection('unsupported_avatar', `无法入座：${reason}`);
}

export async function executeSeatDirective(
  action: { action: 'sit' | 'stand'; prop: string },
  controller: SeatDirectiveController | null,
  isCancelled?: () => boolean,
  onSitStarted?: (revision: number | null) => void,
): Promise<SeatDirectiveOutcome> {
  if (!controller) return rejection('unsupported_avatar', '当前形象不支持座椅指令');
  if (isCancelled?.()) return cancelled('表演已取消');

  if (action.action === 'stand') {
    if (!controller.standUp) return rejection('unsupported_avatar', '当前形象不支持起身指令');
    controller.standUp();
    return waitForStand(controller, isCancelled);
  }

  if (!controller.sitAtProp) return rejection('unsupported_avatar', '当前形象不支持走近入座');
  const started = controller.sitAtProp(action.prop);
  if (!started.ok) return startFailure(action.prop, started.reasons);
  const revision = seatRevisionOf(controller);
  onSitStarted?.(revision);
  return waitForSeated(controller, revision, isCancelled);
}

function seatRevisionOf(controller: SeatDirectiveController): number | null {
  const revision = controller.seatDebug?.sequence?.revision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) ? revision : null;
}

/** 没有 revision 证明或序列已换代时，不允许旧等待者调用全局 standUp。 */
function standUpIfOwned(controller: SeatDirectiveController, revision: number | null): void {
  if (revision === null) return;
  controller.standUpIfRevision?.(revision);
}

async function waitForSeated(
  controller: SeatDirectiveController,
  revision: number | null,
  isCancelled?: () => boolean,
): Promise<SeatDirectiveOutcome> {
  const deadline = Date.now() + SIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isCancelled?.()) {
      standUpIfOwned(controller, revision);
      return cancelled('入座被取消');
    }
    const phase = phaseOf(controller);
    if (phase === 'seated') return { ok: true };
    if (phase === 'idle') {
      const failure = failureOf(controller);
      // 同一时间轴里后续的 stand 主动取消了尚未完成的 sit：视为该步已被正常收尾，
      // 避免两个并发指令把“主动起身”误报成入座失败。
      if (failure === 'stand-up') return { ok: true };
      if (failure && TAKEOVER_FAILURES.has(failure)) return cancelled(`入座被接管：${failure}`);
      return failure
        ? rejection('unsupported_avatar', `入座未完成：${failure}`)
        : rejection('unsupported_avatar', '入座序列提前结束');
    }
    await delay(POLL_MS);
  }
  standUpIfOwned(controller, revision);
  return rejection('unsupported_avatar', '入座等待超时（seat-timeout）');
}

async function waitForStand(
  controller: SeatDirectiveController,
  isCancelled?: () => boolean,
): Promise<SeatDirectiveOutcome> {
  const deadline = Date.now() + STAND_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isCancelled?.()) return cancelled('起身被取消');
    if (phaseOf(controller) === 'idle' && weightOf(controller) <= STOOD_WEIGHT) return { ok: true };
    await delay(POLL_MS);
  }
  return rejection('unsupported_avatar', '起身等待超时（stand-timeout）');
}
