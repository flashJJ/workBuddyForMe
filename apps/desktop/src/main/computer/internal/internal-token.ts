import { randomBytes } from 'node:crypto';
import {
  INTERNAL_CONTROL_TOKEN_ENV,
  INTERNAL_CONTROL_TOKEN_MIN_LENGTH,
} from '@wbfm/shared/schemas';

let desktopInternalToken: string | null = null;

/**
 * v7.10 Task 0：桌面主进程内部核销凭证捕获/生成（R1-2）。
 * - 隔离 E2E 可由测试启动器通过 env 注入（要求长度 ≥32）；否则每进程 randomBytes(32)。
 * - 无论来源，读取后立即从自身 env 删除；仅由 main 闭包持有并分发给 fork 的 core/控制通道验证方。
 * - 严禁写入磁盘、发现文件、日志、renderer/preload/argv/IPC。
 */
export function captureDesktopInternalControlToken(env: NodeJS.ProcessEnv = process.env): string {
  const provided = env[INTERNAL_CONTROL_TOKEN_ENV];
  delete env[INTERNAL_CONTROL_TOKEN_ENV];
  const token = typeof provided === 'string' && provided.length >= INTERNAL_CONTROL_TOKEN_MIN_LENGTH
    ? provided
    : randomBytes(32).toString('hex');
  desktopInternalToken = token;
  return token;
}

/** 获取 main 闭包内内部凭证（未捕获时惰性捕获一次） */
export function getDesktopInternalControlToken(): string {
  return desktopInternalToken ?? captureDesktopInternalControlToken();
}
