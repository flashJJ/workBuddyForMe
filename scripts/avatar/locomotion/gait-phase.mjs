/**
 * v7.8 Task 1 判伪工装：确定性步态相位，不接 VrmController、IK 或窗口移动。
 * 相位是状态机输入，不是“步态自然度”或 go 决策；支撑事件仍需足高/垂直速度复核。
 */
const TAU = Math.PI * 2;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeGaitPhase(phase) {
  if (!finite(phase)) return null;
  const normalized = phase % 1;
  if (normalized >= 0) return normalized;
  // 极小负数 + 1 会四舍五入为 1；[0,1) 的端点必须回到 0。
  const positive = normalized + 1;
  return positive >= 1 ? 0 : positive;
}

/**
 * @param {number} previousPhase [0,1)
 * @param {number} dtSeconds 实际模拟/帧间隔；负数、NaN 和超过 250ms 的缺口不推进。
 * @param {number} cyclesPerSecond 非负步频；0 表示静止。
 */
export function advanceGaitPhase(previousPhase, dtSeconds, cyclesPerSecond) {
  const phase = normalizeGaitPhase(previousPhase);
  if (phase === null || !finite(dtSeconds) || dtSeconds < 0 || dtSeconds > 0.25 ||
      !finite(cyclesPerSecond) || cyclesPerSecond < 0) return null;
  const next = normalizeGaitPhase(phase + dtSeconds * cyclesPerSecond);
  return { phase: next, wrapped: phase + dtSeconds * cyclesPerSecond >= 1 };
}

/** 左右脚相差半周期；stance 区间为 [offset, offset+stanceDuty)，支持循环回绕。 */
export function gaitSupportEvents(phase, stanceDuty = 0.6) {
  const normalized = normalizeGaitPhase(phase);
  if (normalized === null || !finite(stanceDuty) || stanceDuty <= 0 || stanceDuty >= 1) return null;
  const event = (offset) => {
    const local = normalizeGaitPhase(normalized - offset);
    return { phase: local, stance: local < stanceDuty, swing: local >= stanceDuty };
  };
  return { schema: '7.8-gait-phase-v1', phase: normalized, left: event(0), right: event(0.5) };
}

/** 同输入重复计算一致；这里不根据水平速度反推支撑标签。 */
export function gaitPhaseSequence(startPhase, dtSeconds, cyclesPerSecond, samples) {
  if (!Number.isInteger(samples) || samples < 0 || samples > 100_000) return null;
  let phase = normalizeGaitPhase(startPhase);
  if (phase === null) return null;
  const rows = [];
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

export const GAIT_PHASE_SCHEMA = '7.8-gait-phase-v1';
export const GAIT_TAU = TAU;
