/**
 * v7.8 Task 1：确定性步态相位纯函数（与 scripts/avatar/locomotion/gait-phase.mjs 同口径）。
 * 不接 VrmController、IK 或窗口移动；相位不是自然度或 go 决策。
 */
export const GAIT_PHASE_SCHEMA = '7.8-gait-phase-v1';

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeGaitPhase(phase: number): number | null {
  if (!finite(phase)) return null;
  const normalized = phase % 1;
  if (normalized >= 0) return normalized;
  const positive = normalized + 1;
  return positive >= 1 ? 0 : positive;
}

export function advanceGaitPhase(
  previousPhase: number,
  dtSeconds: number,
  cyclesPerSecond: number,
): { phase: number; wrapped: boolean } | null {
  const phase = normalizeGaitPhase(previousPhase);
  if (phase === null || !finite(dtSeconds) || dtSeconds < 0 || dtSeconds > 0.25 ||
      !finite(cyclesPerSecond) || cyclesPerSecond < 0) return null;
  const raw = phase + dtSeconds * cyclesPerSecond;
  const next = normalizeGaitPhase(raw);
  if (next === null) return null;
  return { phase: next, wrapped: raw >= 1 };
}

export interface GaitSupportEvents {
  schema: typeof GAIT_PHASE_SCHEMA;
  phase: number;
  left: { phase: number; stance: boolean; swing: boolean };
  right: { phase: number; stance: boolean; swing: boolean };
}

/** 左右脚相差半周期；stance 区间 [offset, offset+stanceDuty) 支持循环回绕与双支撑。 */
export function gaitSupportEvents(phase: number, stanceDuty = 0.6): GaitSupportEvents | null {
  const normalized = normalizeGaitPhase(phase);
  if (normalized === null || !finite(stanceDuty) || stanceDuty <= 0 || stanceDuty >= 1) return null;
  const event = (offset: number) => {
    const local = normalizeGaitPhase(normalized - offset);
    if (local === null) return null;
    const stance = local < stanceDuty;
    return { phase: local, stance, swing: !stance };
  };
  const left = event(0);
  const right = event(0.5);
  if (!left || !right) return null;
  return { schema: GAIT_PHASE_SCHEMA, phase: normalized, left, right };
}

export function gaitPhaseSequence(
  startPhase: number,
  dtSeconds: number,
  cyclesPerSecond: number,
  samples: number,
): Array<GaitSupportEvents & { index: number }> | null {
  if (!Number.isInteger(samples) || samples < 0 || samples > 100_000) return null;
  let phase = normalizeGaitPhase(startPhase);
  if (phase === null) return null;
  const rows: Array<GaitSupportEvents & { index: number }> = [];
  for (let index = 0; index <= samples; index += 1) {
    const events = gaitSupportEvents(phase);
    if (!events) return null;
    rows.push({ index, ...events });
    if (index < samples) {
      const next = advanceGaitPhase(phase, dtSeconds, cyclesPerSecond);
      if (!next) return null;
      phase = next.phase;
    }
  }
  return rows;
}
