import fs from 'node:fs';
import path from 'node:path';
import { sanitizeAppPath, type PetCloseReason, type PetWindowAnchorReason } from '@wbfm/shared/pet';
import type { MotionStopReason } from '../motion/pet-motion-contracts';
import { OPEN_CHANGED_CHANNEL } from '../pet-constants';
import { savePetState, type PetState } from '../pet-state';
import type { MainWindowLike, PetWindowLike } from '../pet-types';

/** 渲染进程崩溃：控制台 + userData/pet-crash.log 留痕，供下次定位 */
export function logPetRendererGone(userDataDir: string, details: unknown): void {
  const info = details as { reason?: string; exitCode?: number } | undefined;
  const line = `[${new Date().toISOString()}] reason=${info?.reason ?? 'unknown'} exitCode=${info?.exitCode ?? 'unknown'}`;
  console.error(`[pet] 渲染进程退出：${line}`);
  try {
    fs.appendFileSync(path.join(userDataDir, 'pet-crash.log'), `${line}\n`, 'utf8');
  } catch {
    /* 日志写入失败不影响关窗 */
  }
}

/** 记住最后展示的模型（托盘/命令面板无 modelId 时恢复用） */
export function rememberPetModel(
  userDataDir: string,
  state: PetState,
  modelId: string,
): PetState {
  const next = { ...state, modelId };
  savePetState(userDataDir, next);
  return next;
}

/** 持久化窗口位置；坐标非法时原样返回 */
export function persistPetBounds(
  userDataDir: string,
  state: PetState,
  win: Pick<PetWindowLike, 'getBounds'>,
): PetState {
  const { x, y } = win.getBounds();
  if (!Number.isFinite(x) || !Number.isFinite(y)) return state;
  const next = { ...state, x: Math.round(x), y: Math.round(y) };
  savePetState(userDataDir, next);
  return next;
}

type PetOpenListener = (open: boolean, reason: PetCloseReason | null) => void;
const petOpenListeners = new Set<PetOpenListener>();

/** v7.67 M5：主进程内部订阅桌宠开/关（观察运行时随桌宠关闭即拆除） */
export function onPetOpenChanged(listener: PetOpenListener): () => void {
  petOpenListeners.add(listener);
  return () => { petOpenListeners.delete(listener); };
}

/** 广播开关状态与关闭原因（崩溃关闭不得被前端当成用户偏好落库） */
export function broadcastPetOpen(
  main: MainWindowLike | null,
  open: boolean,
  reason: PetCloseReason | null,
): void {
  for (const listener of petOpenListeners) {
    try { listener(open, reason); } catch { /* 忽略：监听方异常不影响广播 */ }
  }
  if (!main || main.isDestroyed?.()) return;
  try {
    main.webContents.send(OPEN_CHANGED_CHANNEL, { open, reason });
  } catch {
    /* 主窗正在销毁等竞态：忽略 */
  }
}

/** 移动停止原因 → 窗口锚点停止原因（关窗/换窗/显示变化/退出/用户接管） */
export function anchorReasonForMotionStop(reason: MotionStopReason): PetWindowAnchorReason {
  if (reason === 'close') return 'window-closed';
  if (reason === 'window-changed') return 'window-generation-change';
  if (reason === 'display-changed') return 'display-changed';
  if (reason === 'quit') return 'stopped';
  return 'user-takeover';
}

/** 双击角色/关宠：唤回并聚焦主窗（最小化先还原）；可携带站内深链 */
export function focusMainWindow(main: MainWindowLike | null, path?: string): void {
  if (!main || main.isDestroyed?.()) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  // v7.70 SEC-08：拒绝 //host、反斜杠与外部 URL，与私聊窗净化口径一致。
  const safePath = sanitizeAppPath(path);
  if (safePath && !main.isDestroyed?.()) {
    main.webContents.send('app:deep-link', safePath);
  }
}
