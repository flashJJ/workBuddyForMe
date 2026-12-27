/**
 * v7.67 M3：最近观察场景短 TTL 内存 store（120 秒；仅内存、不写长期记忆/磁盘）。
 * 场景变化覆盖旧值；过期、敏感、暂停/清除/关闭由 desktop 调内部 clear 或下次写入失效。
 */
import {
  OBSERVATION_SCENE_TTL_MS,
  observationSceneSummarySchema,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';

interface StoredScene {
  scene: ObservationSceneSummary;
  expiresAt: number;
}

export interface ObservationSceneStore {
  /** 写入新场景（strict 校验且非敏感）；敏感/非法输入会清空旧值并返回 false */
  set(scene: ObservationSceneSummary | null | undefined, now?: number): boolean;
  /** 读取未过期场景；过期自动清除并返回 null */
  get(now?: number): ObservationSceneSummary | null;
  clear(): void;
}

export function createObservationSceneStore(
  ttlMs: number = OBSERVATION_SCENE_TTL_MS,
): ObservationSceneStore {
  let stored: StoredScene | null = null;
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : OBSERVATION_SCENE_TTL_MS;
  return {
    set(scene, now = Date.now()) {
      if (!scene || scene.sensitive) {
        stored = null;
        return false;
      }
      const parsed = observationSceneSummarySchema.safeParse(scene);
      if (!parsed.success || parsed.data.sensitive) {
        stored = null;
        return false;
      }
      stored = { scene: parsed.data, expiresAt: now + ttl };
      return true;
    },
    get(now = Date.now()) {
      if (!stored) return null;
      if (now > stored.expiresAt) {
        stored = null;
        return null;
      }
      return stored.scene;
    },
    clear() {
      stored = null;
    },
  };
}

const STORE_GLOBAL_KEY = '__WBFM_OBSERVATION_SCENE_STORE__' as const;
type StoreHolder = { [STORE_GLOBAL_KEY]?: ObservationSceneStore };

function globalStore(): ObservationSceneStore {
  const holder = globalThis as StoreHolder;
  if (!holder[STORE_GLOBAL_KEY]) holder[STORE_GLOBAL_KEY] = createObservationSceneStore();
  return holder[STORE_GLOBAL_KEY]!;
}

export function setRecentObservationScene(scene: ObservationSceneSummary | null | undefined, now?: number): boolean {
  return globalStore().set(scene, now);
}

export function getRecentObservationScene(now?: number): ObservationSceneSummary | null {
  return globalStore().get(now);
}

export function clearRecentObservationScene(): void {
  globalStore().clear();
}
