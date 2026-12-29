import fs from 'node:fs';
import path from 'node:path';

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

/**
 * 主窗最小宽度：侧栏 224 + 会话栏 240 + 头像栏 256，对话区至少保留约 480。
 * 低于该宽度时聊天头部与输入区会互相挤压。
 */
export const MIN_WINDOW_WIDTH = 1200;
/** 主窗最小高度：头部与输入区之外，消息区至少保留约 550。 */
export const MIN_WINDOW_HEIGHT = 720;

export const DEFAULT_WINDOW_STATE: WindowState = { width: 1280, height: 800 };

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 窗口至少要有这么多像素落在某个显示器内，才认为历史位置仍可用 */
const MIN_VISIBLE_PX = 80;

/**
 * 显示器变更（拔掉扩展屏/改分辨率）后，持久化的 x/y 可能落在屏幕外。
 * 这种状态必须丢弃坐标交给系统居中，否则用户会看到「应用启动了但没有窗口」。
 * v7.70：大屏保存的宽高超过当前显示器时同步夹到工作区，并把仍可见窗口的位置夹回屏内，
 * 避免坐标可见但尺寸/底部控件越界。
 */
export function ensureVisibleWindowState(
  state: WindowState,
  displays: readonly DisplayWorkArea[],
): WindowState {
  if (displays.length === 0) return state;
  const largest = displays.reduce((best, area) =>
    area.width * area.height > best.width * best.height ? area : best,
  );
  let area = largest;
  const hasCoords = state.x !== undefined && state.y !== undefined;
  let visible = false;
  if (hasCoords) {
    let bestOverlap = 0;
    for (const candidate of displays) {
      const overlapX =
        Math.min(state.x! + state.width, candidate.x + candidate.width) - Math.max(state.x!, candidate.x);
      const overlapY =
        Math.min(state.y! + state.height, candidate.y + candidate.height) - Math.max(state.y!, candidate.y);
      if (overlapX >= MIN_VISIBLE_PX && overlapY >= MIN_VISIBLE_PX) {
        const overlap = overlapX * overlapY;
        if (!visible || overlap > bestOverlap) {
          visible = true;
          bestOverlap = overlap;
          area = candidate;
        }
      }
    }
  }
  const width = Math.min(state.width, area.width);
  const height = Math.min(state.height, area.height);
  if (!hasCoords || !visible) {
    const { x: _x, y: _y, ...rest } = state;
    return { ...rest, width, height };
  }
  const x = Math.max(area.x, Math.min(state.x!, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(state.y!, area.y + area.height - height));
  if (width === state.width && height === state.height && x === state.x && y === state.y) return state;
  return { ...state, x, y, width, height };
}

/** 读取上次窗口位置/尺寸；损坏或缺省回退默认值，过小尺寸抬到最小值 */
export function loadWindowState(userDataDir: string): WindowState {
  const file = stateFile(userDataDir);
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    return {
      ...DEFAULT_WINDOW_STATE,
      ...parsed,
      width: clampDimension(parsed.width, DEFAULT_WINDOW_STATE.width, MIN_WINDOW_WIDTH),
      height: clampDimension(parsed.height, DEFAULT_WINDOW_STATE.height, MIN_WINDOW_HEIGHT),
    };
  } catch {
    return { ...DEFAULT_WINDOW_STATE };
  }
}

/** 持久化窗口状态（best-effort，失败不影响退出） */
export function saveWindowState(userDataDir: string, state: WindowState): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(stateFile(userDataDir), JSON.stringify(state), 'utf8');
  } catch {
    /* 忽略窗口状态写入失败 */
  }
}

function stateFile(userDataDir: string): string {
  return path.join(userDataDir, 'window-state.json');
}

function clampDimension(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(value, min);
}
