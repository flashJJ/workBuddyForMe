import { Button, Key, keyboard, mouse, Point } from '@nut-tree-fork/nut-js';
import type { KeyName, MouseButton } from '@wbfm/shared/schemas';

/**
 * v0.7 M2 键鼠执行薄封装（注入式可测）。
 * 坐标一律为真实屏幕物理像素——与 screen_snapshot 换算回的坐标系一致；
 * nut-js/libnut 在 DPI-aware 进程下使用物理像素，无需再做 DIP 换算。
 */
export interface InputBackend {
  moveMouse(x: number, y: number, signal?: AbortSignal): Promise<void>;
  getMousePosition(): Promise<{ x: number; y: number }>;
  /** 可中止的发送前等待（不产生任何物理副作用；点击编排在移动光标前先等待） */
  waitBeforeAction(signal?: AbortSignal): Promise<void>;
  click(
    button: MouseButton,
    double: boolean,
    signal?: AbortSignal,
    options?: { skipPreActionDelay?: boolean },
  ): Promise<void>;
  scroll(dx: number, dy: number, signal?: AbortSignal): Promise<void>;
  typeText(text: string, signal?: AbortSignal): Promise<void>;
  pressKeys(keys: KeyName[], signal?: AbortSignal): Promise<void>;
}

/**
 * v7.10 P2-2：鼠标点击编排统一入口。
 * 发送前等待先于任何物理副作用：等待期间急停 → 不移动光标/不显示指示/不点击（可诚实归 pre_execution）。
 * 等待结束即进入已发送阶段：moveMouse + onBeforeClick + click 连续执行，不再在两步之间因 abort 只做一半。
 */
export async function clickAtPoint(
  input: Pick<InputBackend, 'waitBeforeAction' | 'moveMouse' | 'click'>,
  point: { x: number; y: number },
  button: MouseButton,
  double: boolean,
  signal?: AbortSignal,
  onBeforeClick?: (x: number, y: number) => void,
): Promise<void> {
  await input.waitBeforeAction(signal);
  await input.moveMouse(point.x, point.y);
  onBeforeClick?.(point.x, point.y);
  await input.click(button, double, undefined, { skipPreActionDelay: true });
}

/** v7.8 Task 6：急停取消的待执行输入；已发出的点击/按键无法撤回 */
function inputAborted(): Error & { status?: number; code?: string } {
  const error = new Error('input_aborted') as Error & { status?: number; code?: string };
  error.name = 'AbortError';
  error.status = 409;
  error.code = 'input_aborted';
  return error;
}

function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw inputAborted();
}

const BUTTON_MAP: Record<MouseButton, Button> = {
  left: Button.LEFT,
  right: Button.RIGHT,
  middle: Button.MIDDLE,
};

/** KeyName → nut-js Key 枚举映射（取各键左手位） */
const KEY_MAP: Record<KeyName, Key> = {
  control: Key.LeftControl,
  shift: Key.LeftShift,
  alt: Key.LeftAlt,
  meta: Key.LeftSuper,
  enter: Key.Enter,
  escape: Key.Escape,
  tab: Key.Tab,
  space: Key.Space,
  backspace: Key.Backspace,
  delete: Key.Delete,
  up: Key.Up,
  down: Key.Down,
  left: Key.Left,
  right: Key.Right,
  home: Key.Home,
  end: Key.End,
  pageup: Key.PageUp,
  pagedown: Key.PageDown,
  f1: Key.F1, f2: Key.F2, f3: Key.F3, f4: Key.F4, f5: Key.F5, f6: Key.F6,
  f7: Key.F7, f8: Key.F8, f9: Key.F9, f10: Key.F10, f11: Key.F11, f12: Key.F12,
  a: Key.A, b: Key.B, c: Key.C, d: Key.D, e: Key.E, f: Key.F, g: Key.G,
  h: Key.H, i: Key.I, j: Key.J, k: Key.K, l: Key.L, m: Key.M, n: Key.N,
  o: Key.O, p: Key.P, q: Key.Q, r: Key.R, s: Key.S, t: Key.T, u: Key.U,
  v: Key.V, w: Key.W, x: Key.X, y: Key.Y, z: Key.Z,
  0: Key.Num0, 1: Key.Num1, 2: Key.Num2, 3: Key.Num3, 4: Key.Num4,
  5: Key.Num5, 6: Key.Num6, 7: Key.Num7, 8: Key.Num8, 9: Key.Num9,
};

/** 设置剪贴板文本（Electron 44 起 clipboard.writeText 为异步）；测试可注入 */
export type ClipboardSetter = (text: string) => Promise<void>;

export interface NutInputOptions {
  /** 非 ASCII 文本输入走「剪贴板 + Ctrl+V」粘贴（libnut 逐键敲中文不可靠） */
  setClipboard?: ClipboardSetter;
  /** 每次动作前的等待（ms），给用户看到指示圈的反应时间；默认 300 */
  preActionDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

// ASCII 判定的字符类必须覆盖 0x00-0x1F 控制区段（正则本意即匹配完整 7 位 ASCII）
// eslint-disable-next-line no-control-regex
const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

export function createNutInputBackend(options: NutInputOptions = {}): InputBackend {
  const setClipboard = options.setClipboard;
  const delay = options.preActionDelayMs ?? 300;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  keyboard.config.autoDelayMs = 20;

  async function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    ensureNotAborted(signal);
    if (ms <= 0) return;
    if (!signal) {
      await sleep(ms);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(inputAborted());
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      void sleep(ms).then(
        () => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        (error) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  async function beforeAction(signal?: AbortSignal): Promise<void> {
    await waitAbortable(delay, signal);
  }

  return {
    async moveMouse(x, y, signal) {
      ensureNotAborted(signal);
      await mouse.setPosition(new Point(x, y));
    },

    async getMousePosition() {
      const p = await mouse.getPosition();
      return { x: Math.round(p.x), y: Math.round(p.y) };
    },

    async waitBeforeAction(signal) {
      await beforeAction(signal);
    },

    async click(button, double, signal, options) {
      if (!options?.skipPreActionDelay) {
        await beforeAction(signal);
        ensureNotAborted(signal);
      }
      const b = BUTTON_MAP[button];
      if (double) await mouse.doubleClick(b);
      else await mouse.click(b);
    },

    async scroll(dx, dy, signal) {
      ensureNotAborted(signal);
      if (dy > 0) await mouse.scrollUp(dy);
      if (dy < 0) await mouse.scrollDown(-dy);
      if (dx > 0) await mouse.scrollRight(dx);
      if (dx < 0) await mouse.scrollLeft(-dx);
    },

    async typeText(text, signal) {
      await beforeAction(signal);
      ensureNotAborted(signal);
      if (isAscii(text) || !setClipboard) {
        await keyboard.type(text);
        return;
      }
      // 非 ASCII（中文等）：libnut 逐键输入不可靠，改走剪贴板粘贴
      // Electron 44 起 writeText 异步，必须等写入完成再按 Ctrl+V，否则粘贴到旧内容
      await setClipboard(text);
      ensureNotAborted(signal);
      await keyboard.pressKey(Key.LeftControl, Key.V);
      await keyboard.releaseKey(Key.V, Key.LeftControl);
    },

    async pressKeys(keys, signal) {
      await beforeAction(signal);
      ensureNotAborted(signal);
      const mapped = keys.map((k) => KEY_MAP[k] as Key);
      await keyboard.pressKey(...mapped);
      await keyboard.releaseKey(...[...mapped].reverse());
    },
  };
}
