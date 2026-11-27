/**
 * v5.6 首启标记（userData/pet-first-run.json）。
 *
 * 只记录「是否已首次打开 / 用户是否主动关闭 / 首次互动时间」，不写数据库、
 * 不上传。文件损坏时按未打开处理，best-effort 写入。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PetFirstInteractionKind } from '@wbfm/shared/pet';

export interface PetFirstRunState {
  openedAt?: string;
  closedByUser?: boolean;
  firstInteractionAt?: string;
  firstInteractionKind?: PetFirstInteractionKind;
}

const FILE_NAME = 'pet-first-run.json';

function filePath(userDataDir: string): string {
  return path.join(userDataDir, FILE_NAME);
}

export function loadPetFirstRun(userDataDir: string): PetFirstRunState {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(userDataDir), 'utf8')) as Partial<PetFirstRunState>;
    return {
      openedAt: typeof parsed.openedAt === 'string' ? parsed.openedAt : undefined,
      closedByUser: parsed.closedByUser === true,
      firstInteractionAt:
        typeof parsed.firstInteractionAt === 'string' ? parsed.firstInteractionAt : undefined,
      firstInteractionKind:
        parsed.firstInteractionKind === 'touch' || parsed.firstInteractionKind === 'chat'
          ? parsed.firstInteractionKind
          : undefined,
    };
  } catch {
    return {};
  }
}

export function savePetFirstRun(userDataDir: string, state: PetFirstRunState): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(filePath(userDataDir), JSON.stringify(state), 'utf8');
  } catch {
    /* 忽略首启标记写入失败 */
  }
}

export function markPetFirstRunOpened(userDataDir: string, at = new Date()): PetFirstRunState {
  const state = loadPetFirstRun(userDataDir);
  if (state.openedAt) return state;
  const next: PetFirstRunState = { ...state, openedAt: at.toISOString() };
  savePetFirstRun(userDataDir, next);
  return next;
}

export function markPetFirstRunClosedByUser(userDataDir: string): PetFirstRunState {
  const state = loadPetFirstRun(userDataDir);
  const next: PetFirstRunState = { ...state, closedByUser: true };
  savePetFirstRun(userDataDir, next);
  return next;
}

export function markPetFirstInteraction(
  userDataDir: string,
  kind: PetFirstInteractionKind,
  at = new Date(),
): PetFirstRunState {
  const state = loadPetFirstRun(userDataDir);
  if (state.firstInteractionAt) return state;
  const next: PetFirstRunState = {
    ...state,
    firstInteractionAt: at.toISOString(),
    firstInteractionKind: kind,
  };
  savePetFirstRun(userDataDir, next);
  return next;
}

/** v5.6：首次运行且用户未主动关闭过桌宠时，启动时强制打开一次 */
export function shouldOpenPetOnFirstRun(userDataDir: string): boolean {
  const state = loadPetFirstRun(userDataDir);
  return !state.openedAt && state.closedByUser !== true;
}
