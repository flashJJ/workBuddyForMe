/**
 * v6.13 M2：演出会话接管后的统一清理（纯编排，便于三态单测）。
 *
 * - exit：收场——手持件收势、场景组收起、缩放按 returnOnEnd 回落、客串渐隐；
 * - replay：换场/重播——道具与场景组直接收掉、缩放立即回 1、客串回到隐藏初态；
 * - interrupt：外部卸载/打断——先收客串再收道具，其余同 replay；
 * - act：多幕换景——清动作/道具/场景组/缩放，客串由幕声明的在场列表接管。
 */

export type CleanupTrigger = 'exit' | 'replay' | 'interrupt' | 'act';

export interface SessionCleanupTargets {
  props: { clear(): void };
  scenes: { clear(): void };
  scales: { end(): void; clear(): void };
  guests: { end(): void; reset(): void };
  body?: { clear(): void };
}

export function runSessionCleanup(trigger: CleanupTrigger, targets: SessionCleanupTargets): void {
  if (trigger === 'exit') {
    targets.props.clear();
    targets.scenes.clear();
    targets.scales.end();
    targets.guests.end();
    targets.body?.clear();
    return;
  }
  if (trigger === 'act') {
    targets.props.clear();
    targets.scenes.clear();
    targets.scales.clear();
    targets.body?.clear();
    return;
  }
  if (trigger === 'interrupt') targets.guests.reset();
  targets.props.clear();
  targets.scenes.clear();
  targets.scales.clear();
  if (trigger === 'replay') targets.guests.reset();
  targets.body?.clear();
}
