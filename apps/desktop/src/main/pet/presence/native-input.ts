/**
 * v5.7 原生输入钩子（可选依赖 uiohook-napi）。
 *
 * 只在用户显式开启「打字节奏」且 presence 运行时启动；加载失败/平台不支持时
 * 返回 null，调用方回落 Tier 1 鼠标/空闲采样，不影响桌宠。
 * 事件回调不携带键值：本模块只暴露「发生了一次按键」。
 */
import { createRequire } from 'node:module';
import path from 'node:path';

export interface PetNativeInput {
  isAvailable(): boolean;
  start(onKey: () => void): void;
  stop(): void;
}

interface UiohookLike {
  on(event: 'keydown', cb: () => void): void;
  off(event: 'keydown', cb: () => void): void;
  start(): void;
  stop(): void;
}

interface UiohookModule {
  uIOhook: UiohookLike;
}

// 打包/主进程为 CJS（__filename 可用）；Vitest 为 ESM，回落到 cwd 以正常解析模块
const requireBase =
  typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'index.js');
const nodeRequire = createRequire(requireBase);
let cached: PetNativeInput | null | undefined;

function createNativeInput(mod: UiohookModule): PetNativeInput {
  const hook = mod.uIOhook;
  let started = false;
  let listener: (() => void) | null = null;

  return {
    isAvailable: () => true,
    start(onKey) {
      if (started) return;
      listener = () => onKey();
      hook.on('keydown', listener);
      hook.start();
      started = true;
    },
    stop() {
      if (!started) return;
      started = false;
      try {
        hook.stop();
      } catch {
        /* 重复 stop / 驱动已卸载：忽略 */
      }
      if (listener) {
        try {
          hook.off('keydown', listener);
        } catch {
          /* 同上 */
        }
        listener = null;
      }
    },
  };
}

/** 惰性加载并缓存结果：打包态缺二进制、ABI 不匹配都只降级一次 */
export function loadPetNativeInput(): PetNativeInput | null {
  if (cached !== undefined) return cached;
  try {
    const mod = nodeRequire('uiohook-napi') as UiohookModule;
    if (!mod?.uIOhook) throw new Error('uiohook-napi 模块结构不符');
    cached = createNativeInput(mod);
  } catch (error) {
    cached = null;
    console.error('[wbfm] 打字节奏不可用（uiohook-napi 加载失败，已降级）:', error);
  }
  return cached;
}

/** 测试注入/重置缓存 */
export function resetPetNativeInputCache(): void {
  cached = undefined;
}
