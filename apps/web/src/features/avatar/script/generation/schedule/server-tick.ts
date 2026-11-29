import type { SecretCipher } from '@wbfm/core/secrets';
import type { DatabaseInstance } from '@wbfm/database';
import type { AppSettings } from '@wbfm/shared/types';
import { createPetScriptServer } from '../server';
import type { TopicSearch } from '../topics';
import { quietHoursFrom } from './schedule';

/**
 * 服务端每日剧场心跳（v6.0 前置修复）。
 *
 * 此前的到期检查只挂在桌宠窗口的 `useGeneratedScripts` 里，桌宠一关就再也没有 tick；
 * 这里改为服务端常驻（15 分钟一次，启动 1 分钟后首查），未开启/未到期/勿扰时零副作用。
 * 客户端心跳保留：两边都调 `/api/pet/script/tick`，调度器按日期与间隔自行去重。
 */

const HOLDER_KEY = '__WBFM_PET_SCRIPT_TICK__';
const INTERVAL_MS = 15 * 60 * 1000;
const FIRST_DELAY_MS = 60 * 1000;

export interface PetScriptTickServices {
  db: DatabaseInstance;
  cipher: SecretCipher;
  search?: TopicSearch;
  settings: { get(): AppSettings };
}

type ServerFactory = typeof createPetScriptServer;

interface Holder {
  [HOLDER_KEY]?: { boot: ReturnType<typeof setTimeout>; timer: ReturnType<typeof setInterval> };
}

/** 注册服务端心跳；重复调用只保留一份（Next 热重载安全） */
export function ensurePetScriptServerTick(
  getServices: () => PetScriptTickServices,
  createServer: ServerFactory = createPetScriptServer,
): void {
  const holder = globalThis as Holder;
  if (holder[HOLDER_KEY]) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      const services = getServices();
      await createServer({
        db: services.db,
        cipher: services.cipher,
        search: services.search,
        quietHours: () => quietHoursFrom(services.settings.get()),
      }).scheduler.tick();
    })()
      .catch((error: unknown) => console.warn('[pet-script] 服务端定时生成失败', error))
      .finally(() => {
        running = false;
      });
  };
  const boot = setTimeout(tick, FIRST_DELAY_MS);
  (boot as { unref?: () => void }).unref?.();
  const timer = setInterval(tick, INTERVAL_MS);
  (timer as { unref?: () => void }).unref?.();
  holder[HOLDER_KEY] = { boot, timer };
}

/** 仅供测试：清掉单例，避免用例之间互相吞掉定时器 */
export function resetPetScriptServerTickForTest(): void {
  const holder = globalThis as Holder;
  const current = holder[HOLDER_KEY];
  if (current) {
    clearTimeout(current.boot);
    clearInterval(current.timer);
    delete holder[HOLDER_KEY];
  }
}
