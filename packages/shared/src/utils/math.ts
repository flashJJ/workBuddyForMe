/**
 * 数值钳制（v7.35）：收敛仓库内重复的 clamp / clamp01 实现，作为唯一规范实现。
 *
 * - `clamp(value, min, max)`：min ≤ max 时等价于 Math.min(max, Math.max(min, value))；
 *   min > max 的非法区间返回 min（沿用原 transition / pet-chat-window 的兜底口径）。
 * - `clamp01(value)`：固定 [0, 1]；NaN 透传（与非有限值相关的特例由调用方自备包装）。
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}
