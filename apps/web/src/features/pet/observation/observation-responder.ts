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
    trigger?: 'scheduled' | 'user_once',
  ): ObservationSceneSummary | null;
  clear(): void;
}

export function createObservationResponder(): ObservationResponder {
  let lastProactiveAt: number | undefined;
  const fingerprintAt = new Map<string, number>();
  return {
    consider(scene, now, gates = {}, trigger = 'scheduled') {
      if (!scene || scene.sensitive) return null;
      const explicit = trigger === 'user_once';
      const lastFingerprintAt = fingerprintAt.get(scene.fingerprint);
      // 显式单次请求不受主动重要度/冷却门控；仍受敏感/TTL/让位（安静/打字/会议/全屏/隐私/暂停/占用）约束
      const decisionScene = explicit && scene.salience === 'low'
        ? { ...scene, salience: 'normal' as const }
        : scene;
      const decision = decideObservationSurface({
        scene: decisionScene,
        now,
        ...(!explicit && lastProactiveAt !== undefined ? { lastProactiveAt } : {}),
        ...(!explicit && lastFingerprintAt !== undefined ? { lastFingerprintAt } : {}),
        ...gates,
      });
      if (!decision.surface) return null;
      // 显式请求也记录指纹/全局时间，防止紧随其后的主动观察重复刷屏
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
