/**
 * v6.5 M2：私聊窗位置/尺寸/驻留状态（userData JSON，不进数据库、不进备份）。
 *
 * 解析与 v1 迁移由 shared 的 v2 parser 负责（契约见 packages/shared/src/pet/window）；
 * 本模块只做 best-effort 文件读写与工作区夹取。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PET_CHAT_WINDOW_STATE_VERSION,
  parsePetChatWindowState,
  type PetChatWindowBounds,
  type PetChatWindowState,
} from '@wbfm/shared/pet';
import { clamp } from '@wbfm/shared';

export type { PetChatWindowBounds, PetChatWindowState };

/** 与主窗 window-state 的 DisplayWorkArea 同形，避免跨模块耦合 */
export interface PetChatWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
  /** v7.70：主屏标记（Electron getAllDisplays 顺序不保证，不能默认 areas[0] 是主屏） */
  isPrimary?: boolean;
}

const PET_CHAT_WINDOW_FILE = 'pet-chat-window.json';
const PET_CHAT_WINDOW_DEFAULT_WIDTH = 420;
const PET_CHAT_WINDOW_DEFAULT_HEIGHT = 640;
export const PET_CHAT_WINDOW_MIN_WIDTH = 360;
export const PET_CHAT_WINDOW_MIN_HEIGHT = 480;

/** 与桌宠/工作区边缘的间距 */
const EDGE_GAP = 12;
/** 至少这么多像素落在工作区内才认为历史坐标可用 */
const MIN_VISIBLE_PX = 80;
const FALLBACK_AREA: PetChatWorkArea = { x: 0, y: 0, width: 1280, height: 800 };

/** 读状态；文件缺失/损坏/版本未知返回 null，由调用方回落到默认位置 */
export function loadPetChatWindowState(userDataDir: string): PetChatWindowState | null {
  try {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(userDataDir, PET_CHAT_WINDOW_FILE), 'utf8'),
    );
    return parsePetChatWindowState(raw);
  } catch {
    return null;
  }
}

/** best-effort 写入 v2；失败不影响开窗/退出 */
export function savePetChatWindowState(
  userDataDir: string,
  state: PetChatWindowState,
): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, PET_CHAT_WINDOW_FILE),
      JSON.stringify({ ...state, version: PET_CHAT_WINDOW_STATE_VERSION }),
      'utf8',
    );
  } catch {
    /* 忽略窗口状态写入失败 */
  }
}

/**
 * 计算可用的窗口位置：
 * 1. 尺寸夹到工作区（下限 360×480）；
 * 2. 历史坐标仍可见 → 原坐标夹进工作区；
 * 3. 否则贴桌宠右侧（越界翻到左侧）；
 * 4. 再否则主工作区右侧居中。
 */
export function resolvePetChatWindowBounds(
  state: PetChatWindowState | null,
  displays: readonly PetChatWorkArea[],
  anchor: PetChatWindowBounds | null,
): PetChatWindowBounds {
  const areas = displays.length > 0 ? displays : [FALLBACK_AREA];
  const saved = state?.bounds;

  if (saved && isVisible(saved, areas)) {
    // v7.70：按窗口所在显示器的工作区夹取尺寸，避免副屏大窗被主屏尺寸截断
    const area = pickArea(areas, saved.x + saved.width / 2, saved.y + saved.height / 2);
    const width = clampDimension(saved.width, PET_CHAT_WINDOW_DEFAULT_WIDTH, PET_CHAT_WINDOW_MIN_WIDTH, area.width);
    const height = clampDimension(saved.height, PET_CHAT_WINDOW_DEFAULT_HEIGHT, PET_CHAT_WINDOW_MIN_HEIGHT, area.height);
    return {
      width,
      height,
      x: clampRounded(saved.x, area.x, area.x + area.width - width),
      y: clampRounded(saved.y, area.y, area.y + area.height - height),
    };
  }

  if (anchor) {
    const area = pickArea(areas, anchor.x + anchor.width / 2, anchor.y + anchor.height / 2);
    const width = clampDimension(saved?.width, PET_CHAT_WINDOW_DEFAULT_WIDTH, PET_CHAT_WINDOW_MIN_WIDTH, area.width);
    const height = clampDimension(saved?.height, PET_CHAT_WINDOW_DEFAULT_HEIGHT, PET_CHAT_WINDOW_MIN_HEIGHT, area.height);
    const right = anchor.x + anchor.width + EDGE_GAP;
    const left = anchor.x - width - EDGE_GAP;
    const x = right + width <= area.x + area.width ? right : left >= area.x ? left : area.x + area.width - width;
    return { width, height, x: clampRounded(x, area.x, area.x + area.width - width), y: clampRounded(anchor.y, area.y, area.y + area.height - height) };
  }

  return defaultPetChatWindowBounds(areas);
}

/** 默认位置：主工作区右侧、垂直居中、默认尺寸（重置位置复用同一口径） */
export function defaultPetChatWindowBounds(
  displays: readonly PetChatWorkArea[],
): PetChatWindowBounds {
  const areas = displays.length > 0 ? displays : [FALLBACK_AREA];
  const primary = primaryArea(areas);
  const width = clampDimension(undefined, PET_CHAT_WINDOW_DEFAULT_WIDTH, PET_CHAT_WINDOW_MIN_WIDTH, primary.width);
  const height = clampDimension(undefined, PET_CHAT_WINDOW_DEFAULT_HEIGHT, PET_CHAT_WINDOW_MIN_HEIGHT, primary.height);
  return {
    width,
    height,
    x: clampRounded(primary.x + primary.width - width - 24, primary.x, primary.x + primary.width - width),
    y: clampRounded(primary.y + Math.round((primary.height - height) / 2), primary.y, primary.y + primary.height - height),
  };
}

/**
 * v6.4 M5：把「用户这次拖动/缩放」的增量叠加到落盘值上。
 * 基准取上一次系统矩形，而不是创建参数——系统外扩只影响实测矩形，
 * 用增量法就不会把外扩累加进落盘值，反复开关尺寸稳定。
 */
export function applyPetChatWindowDelta(
  persisted: PetChatWindowBounds,
  from: PetChatWindowBounds,
  to: PetChatWindowBounds,
): PetChatWindowBounds {
  return {
    x: persisted.x + (to.x - from.x),
    y: persisted.y + (to.y - from.y),
    width: persisted.width + (to.width - from.width),
    height: persisted.height + (to.height - from.height),
  };
}

/** 历史坐标是否与任一工作区有足够重叠（两轴都要） */
function isVisible(bounds: PetChatWindowBounds, areas: readonly PetChatWorkArea[]): boolean {
  return areas.some((area) => {
    const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapX >= MIN_VISIBLE_PX && overlapY >= MIN_VISIBLE_PX;
  });
}

function primaryArea(areas: readonly PetChatWorkArea[]): PetChatWorkArea {
  return areas.find((area) => area.isPrimary) ?? areas[0]!;
}

/** 点所在工作区；都不包含时回落到主工作区 */
function pickArea(areas: readonly PetChatWorkArea[], x: number, y: number): PetChatWorkArea {
  return (
    areas.find(
      (area) => x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height,
    ) ?? primaryArea(areas)
  );
}

function clampDimension(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const base = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.round(Math.min(Math.max(base, min), Math.max(min, max)));
}

/** 窗口坐标为整数：先按区间钳制再四舍五入 */
function clampRounded(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}
