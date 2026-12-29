import { describe, expect, it, vi } from 'vitest';
import { registerSearchIpc } from './search-ipc';

function makeIpc() {
  const handlers = new Map<string, (event: { sender: unknown }, ...args: unknown[]) => unknown>();
  return {
    ipc: {
      handle: (channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => unknown) => {
        handlers.set(channel, listener);
      },
    },
    handlers,
  };
}

describe('search-ipc（联网搜索一键部署通道）', () => {
  it('v7.70：非白名单 sender 返回 unsupported 且不触发部署/端口校验', async () => {
    const { ipc, handlers } = makeIpc();
    const run = vi.fn();
    registerSearchIpc(ipc, {
      dataDir: 'unused',
      isAllowedSender: (sender) => sender === 'main',
      run,
    });
    const result = await handlers.get('search:deploy-searxng')!({ sender: 'other' }, 18333);
    expect(result).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(run).not.toHaveBeenCalled();
  });

  it('白名单 sender 转发端口并进入部署校验（非法端口快速失败）', async () => {
    const { ipc, handlers } = makeIpc();
    const run = vi.fn();
    registerSearchIpc(ipc, {
      dataDir: 'unused',
      isAllowedSender: (sender) => sender === 'main',
      run,
    });
    const result = await handlers.get('search:deploy-searxng')!({ sender: 'main' }, 99999);
    expect(result).toMatchObject({ ok: false, reason: 'start_failed' });
    expect(run).not.toHaveBeenCalled();
  });
});
