import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { MCP_EXIT_GRACE_MS } from '@wbfm/shared/constants';
import type { JsonRpcId, JsonRpcResponse } from '../jsonrpc';
import type { McpTransport } from '../transport';

export interface PendingRequest {
  requestId: JsonRpcId;
  resolve: (response: JsonRpcResponse) => void;
  reject: (error: Error) => void;
  /** 清理定时器与 abort 监听（不 settle） */
  dispose: () => void;
}

export interface StdioTransportOptions {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** 进程退出或流关闭 */
  onClose?: (detail: { code: number | null; signal: NodeJS.Signals | null }) => void;
  /** 进程 stderr（诊断日志用） */
  onStderr?: (line: string) => void;
  /** v7.10 Task 5：取消通知后等待服务端确认的宽限（缺省 MCP_CANCEL_GRACE_MS） */
  cancelGraceMs?: number;
  /** 单条响应消息字符上限（缺省 8MB；防无换行输出撑爆内存） */
  maxLineChars?: number;
}

export type StdioTransport = McpTransport;

let requestSeq = 0;
export function nextRequestId(): number {
  requestSeq += 1;
  return requestSeq;
}

/** 终止子进程：Windows 整杀进程树，宽限期后强杀 */
export async function stopStdioChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  await new Promise<void>((resolve) => {
    const killTimer = setTimeout(() => {
      if (process.platform === 'win32' && child.pid) {
        // Windows 的 kill() 只终止直接子进程，npx/cmd 包装层下的真实服务会变孤儿
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        }).on('error', () => child.kill('SIGKILL'));
      } else {
        child.kill('SIGKILL');
      }
      resolve();
    }, MCP_EXIT_GRACE_MS);
    child.once('close', () => {
      clearTimeout(killTimer);
      resolve();
    });
    if (process.platform === 'win32' && child.pid) {
      // 进程树整杀（含 npx 拉起的孙进程），避免禁用/重载 MCP 后残留
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      }).on('error', () => child.kill());
    } else {
      child.kill();
    }
  });
}
