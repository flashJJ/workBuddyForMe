/**
 * v7.67 M3：场景摘要 → 桌宠轻气泡门控（重要度/敏感/TTL/让位/同指纹与全局冷却）。
 * 复用 shared `decideObservationSurface`，同指纹重复不刷屏；不产生任何工具调用/写动作。
 */
import {
  decideObservationSurface,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';

export interface ObservationResponderGates {
  quiet?: boolean;
  typing?: boolean;
  meeting?: boolean;
  fullscreen?: boolean;
  privacy?: boolean;
  userPaused?: boolean;
  occupied?: boolean;
}

export interface ObservationResponder {
  /** 返回应展示的场景；被门控/冷却/无价值时返回 null（保持静默） */
  consider(
    scene: ObservationSceneSummary | null | undefined,
    now: number,
    gates?: ObservationResponderGates,
  ): ObservationSceneSummary | null;
  clear(): void;
}

export function createObservationResponder(): ObservationResponder {
  let lastProactiveAt: number | undefined;
  const fingerprintAt = new Map<string, number>();
  return {
    consider(scene, now, gates = {}) {
      if (!scene || scene.sensitive) return null;
      const lastFingerprintAt = fingerprintAt.get(scene.fingerprint);
      const decision = decideObservationSurface({
        scene,
        now,
        ...(lastProactiveAt !== undefined ? { lastProactiveAt } : {}),
        ...(lastFingerprintAt !== undefined ? { lastFingerprintAt } : {}),
        ...gates,
      });
      if (!decision.surface) return null;
      lastProactiveAt = now;
      fingerprintAt.set(scene.fingerprint, now);
      return scene;
    },
    clear() {
      lastProactiveAt = undefined;
      fingerprintAt.clear();
    },
  };
}
