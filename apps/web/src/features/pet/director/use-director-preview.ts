'use client';

import * as React from 'react';
import type {
  PetPerformanceCommand,
  PetPerformanceReceipt,
} from '@wbfm/shared/schemas';
import { apiPost } from '@/lib/api/client';

type DirectorPreviewState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; receipt: PetPerformanceReceipt }
  | { status: 'error'; message: string };

interface DirectorPreview {
  state: DirectorPreviewState;
  run(command: PetPerformanceCommand): Promise<void>;
  stop(): Promise<void>;
}

/** 试演 / 停止：执行仍走服务端桥，门控与预算由桌宠执行器单点判定 */
export function useDirectorPreview(): DirectorPreview {
  const [state, setState] = React.useState<DirectorPreviewState>({ status: 'idle' });
  const running = React.useRef(false);

  const run = React.useCallback(async (command: PetPerformanceCommand) => {
    if (running.current) return;
    running.current = true;
    setState({ status: 'running' });
    try {
      const result = await apiPost<{ receipt: PetPerformanceReceipt }>(
        '/api/pet/perform',
        command,
      );
      setState({ status: 'done', receipt: result.receipt });
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : '试演失败',
      });
    } finally {
      running.current = false;
    }
  }, []);

  const stop = React.useCallback(async () => {
    try {
      // 桌面导演台与宠物窗同属一个 Electron 进程：优先 IPC 取消；
      // IPC 缺失、抛错或返回 false（如私聊窗非主窗被拒）时回落 HTTP 停止，避免静默无效。
      const cancelled = window.wbfm?.pet?.cancelDirective
        ? await window.wbfm.pet.cancelDirective()
        : false;
      if (cancelled) return;
    } catch {
      // IPC 不可用：继续尝试 HTTP 停止
    }
    try {
      await apiPost('/api/pet/stop');
    } catch {
      // 没有进行中的表演或桌宠未开：保持静默，下一次试演会重新报错
    }
  }, []);

  return { state, run, stop };
}
