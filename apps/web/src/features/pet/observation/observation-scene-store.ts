'use client';

/**
 * v7.67 M3：渲染层最近观察场景短 TTL 内存 store（120 秒；不写 localStorage/长期记忆）。
 * 场景变化覆盖旧值；暂停/清除/关闭/卸载即失效。
 */
import {
  OBSERVATION_SCENE_TTL_MS,
  observationSceneSummarySchema,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';

interface StoredEntry {
  scene: ObservationSceneSummary;
  expiresAt: number;
}

export interface ClientObservationSceneStore {
  set(scene: ObservationSceneSummary | null | undefined, at?: number): boolean;
  get(at?: number): ObservationSceneSummary | null;
  clear(): void;
}

export function createClientObservationSceneStore(
  now: () => number = Date.now,
  ttlMs: number = OBSERVATION_SCENE_TTL_MS,
): ClientObservationSceneStore {
  let entry: StoredEntry | null = null;
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : OBSERVATION_SCENE_TTL_MS;
  return {
    set(scene, at = now()) {
      if (!scene || scene.sensitive) {
        entry = null;
        return false;
      }
      const parsed = observationSceneSummarySchema.safeParse(scene);
      if (!parsed.success || parsed.data.sensitive) {
        entry = null;
        return false;
      }
      entry = { scene: parsed.data, expiresAt: at + ttl };
      return true;
    },
    get(at = now()) {
      if (!entry) return null;
      if (at > entry.expiresAt) {
        entry = null;
        return null;
      }
      return entry.scene;
    },
    clear() {
      entry = null;
    },
  };
}

/** 模块级渲染层单例（PetStage 写入/清理，对话追问可从同进程读取） */
export const observationSceneStore = createClientObservationSceneStore();
