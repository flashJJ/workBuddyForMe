import type { SearxngDeployResult } from '@wbfm/shared/search';
import { deploySearxng, type SearxngDeployDeps } from './searxng-deploy';

/**
 * 联网搜索 IPC：一键部署 SearXNG。
 *
 * 部署细节在 searxng-deploy；这里只做通道注册、sender 白名单与端口参数校验。
 */
interface SearchIpcEventLike {
  sender: unknown;
}

interface SearchIpcMainLike {
  handle(
    channel: string,
    listener: (event: SearchIpcEventLike, ...args: unknown[]) => unknown,
  ): void;
}

export interface RegisterSearchIpcDeps extends SearxngDeployDeps {
  /** v7.70：仅主窗/私聊窗可触发本机部署（其余 sender 返回 unsupported 且不执行 docker） */
  isAllowedSender: (sender: unknown) => boolean;
}

export function registerSearchIpc(ipc: SearchIpcMainLike, deps: RegisterSearchIpcDeps): void {
  const { isAllowedSender, ...deployDeps } = deps;
  ipc.handle('search:deploy-searxng', (event, port) => {
    if (!isAllowedSender(event.sender)) {
      const denied: SearxngDeployResult = {
        ok: false,
        reason: 'unsupported',
        message: '当前窗口无权部署 SearXNG',
      };
      return denied;
    }
    return deploySearxng({
      ...deployDeps,
      requestedPort: typeof port === 'number' ? port : undefined,
    });
  });
}
