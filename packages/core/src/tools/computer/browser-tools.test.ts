import { describe, expect, it } from 'vitest';
import type { BrowserOpenRequest } from '@wbfm/shared/schemas';
import { ChannelUnavailableError, type ComputerChannelClient } from '../../computer/channel-client';
import type { ToolContext } from '../types';
import {
  createBrowserObserveTool,
  createBrowserOpenTool,
  createBrowserReadTool,
  createBrowserSnapshotTool,
  createBrowserTypeTool,
  createBrowserTools,
} from './browser-tools';

const unavailable = async () => {
  throw new ChannelUnavailableError('no channel');
};

function fakeClient(overrides: Partial<ComputerChannelClient> = {}): {
  client: ComputerChannelClient;
  calls: Array<{ route: string; args: unknown }>;
} {
  const calls: Array<{ route: string; args: unknown }> = [];
  const client: ComputerChannelClient = {
    getInfo: () => null,
    dispatchWrite: unavailable as never,
    snapshot: unavailable as never,
    displaysList: unavailable as never,
    mouseMove: unavailable as never,
    mouseClick: unavailable as never,
    mouseScroll: unavailable as never,
    keyboardType: unavailable as never,
    keyboardPress: unavailable as never,
    windowList: unavailable as never,
    windowFocus: unavailable as never,
    appLaunch: unavailable as never,
    uiaList: unavailable as never,
    browserOpen: (async (args: BrowserOpenRequest) => {
      calls.push({ route: 'open', args });
      return { ok: true, sessionId: 's1', domain: '8.8.8.8', urlHash: 'hash', title: 'T', status: 200 };
    }) as never,
    browserRead: (async (args: unknown) => {
      calls.push({ route: 'read', args });
      return { ok: true, domain: '8.8.8.8', urlHash: 'hash', text: '页面正文', truncated: false };
    }) as never,
    browserSnapshot: (async (args: unknown) => {
      calls.push({ route: 'snapshot', args });
      return {
        ok: true,
        domain: '8.8.8.8',
        urlHash: 'hash',
        imageBase64: 'cG5n',
        mimeType: 'image/png',
        width: 800,
        height: 600,
      };
    }) as never,
    browserObserve: (async (args: unknown) => {
      calls.push({ route: 'observe', args });
      return {
        ok: true, domain: '8.8.8.8', urlHash: 'hash', frameId: 'main', pageGeneration: 1,
        coordinateMapping: 'dom-only', gaps: { iframes: 1, canvases: 0, shadowRoots: 2 }, truncated: false,
        scroll: { x: 0, y: 120 }, viewport: { width: 800, height: 600, dpr: 1, zoom: 1 },
        elements: [{
          elementRef: 'g1:abc', role: 'button', name: '保存',
          rect: { x: 10, y: 20, width: 80, height: 24 }, visible: true, spatialRect: null,
        }],
      };
    }) as never,
    browserClick: unavailable as never,
    browserType: unavailable as never,
    browserClose: unavailable as never,
    ...overrides,
  };
  return { client, calls };
}

function ctx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    knowledgeBaseIds: [],
    retrieve: async () => [],
    runId: 'run-1',
    policyDomains: { allow: ['8.8.8.8'], deny: [] },
    ...overrides,
  };
}

describe('隔离网页工具（v2.13 M5）', () => {
  it('缺少 runId：返回任务运行上下文提示且不调用通道', async () => {
    const { client, calls } = fakeClient();
    const result = await createBrowserOpenTool(client).run(
      { url: 'https://8.8.8.8' },
      ctx({ runId: undefined }),
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain('任务运行');
    expect(calls).toHaveLength(0);
  });

  it('通道不可用：降级 ok:true，不误计熔断', async () => {
    const { client } = fakeClient({ browserRead: unavailable as never });
    const result = await createBrowserReadTool(client).run({}, ctx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain('纯 Web 模式');
  });

  it('私网 / 非法协议在 core 侧直接拒绝并写审计', async () => {
    const audits: string[] = [];
    const { client, calls } = fakeClient();
    const tool = createBrowserOpenTool(client);
    const blocked = await tool.run(
      { url: 'http://127.0.0.1' },
      ctx({ governanceAudit: (input) => audits.push(input.reasonCode) }),
    );
    expect(blocked.ok).toBe(false);
    expect(audits).toContain('SSRF_BLOCKED');
    expect(calls).toHaveLength(0);

    const file = await tool.run({ url: 'file:///C:/secret.txt' }, ctx());
    expect(file.ok).toBe(false);
  });

  it('v7.38 P0-4：内嵌凭据 URL 在 core 侧拒绝，敏感字段写入错误映射为可读中文', async () => {
    const audits: string[] = [];
    const { client, calls } = fakeClient();
    const open = await createBrowserOpenTool(client).run(
      { url: 'https://user:pass@8.8.8.8/login' },
      ctx({ governanceAudit: (input) => audits.push(input.reasonCode) }),
    );
    expect(open.ok).toBe(false);
    expect(open.output).toContain('内嵌账号密码');
    expect(audits).toContain('URL_REJECTED');
    expect(calls).toHaveLength(0);

    const sensitive = fakeClient({
      browserType: (async () => ({ ok: false, error: 'SENSITIVE_FIELD' })) as never,
    });
    const typed = await createBrowserTypeTool(sensitive.client).run(
      { value: 'secret', selector: 'input[type=password]' },
      ctx(),
    );
    expect(typed.ok).toBe(false);
    expect(typed.output).toContain('敏感字段');
    expect(typed.summary).toContain('SENSITIVE_FIELD');
  });

  it('browser_open 传递 runId 与域名规则并返回域名与哈希', async () => {
    const { client, calls } = fakeClient();
    const result = await createBrowserOpenTool(client).run({ url: 'https://8.8.8.8' }, ctx());
    expect(result.ok).toBe(true);
    expect(calls[0]!.route).toBe('open');
    expect(calls[0]!.args).toMatchObject({
      runId: 'run-1',
      allowDomains: ['8.8.8.8'],
      denyDomains: [],
    });
    expect(result.output).toContain('8.8.8.8');
  });

  it('browser_snapshot 视觉模型注入图片，非视觉降级为文字', async () => {
    const { client } = fakeClient();
    const vision = await createBrowserSnapshotTool(client).run({}, ctx({ visionCapable: true }));
    expect(vision.images).toHaveLength(1);
    const text = await createBrowserSnapshotTool(client).run({}, ctx({ visionCapable: false }));
    expect(text.images).toBeUndefined();
    expect(text.output).toContain('browser_read');
  });

  it('browser_observe 只读返回 DOM/ARIA 摘要与 dom-only/未覆盖提示', async () => {
    const { client, calls } = fakeClient();
    const result = await createBrowserObserveTool(client).run({ maxElements: 20 }, ctx());
    expect(result.ok).toBe(true);
    expect(calls[0]).toEqual({ route: 'observe', args: { runId: 'run-1', maxElements: 20 } });
    expect(result.output).toContain('模式=dom-only');
    expect(result.output).toContain('[button] 保存 ref=g1:abc');
    expect(result.output).toContain('iframe=1');
    expect(result.output).toContain('shadow=2');

    const missingRun = await createBrowserObserveTool(client).run({}, ctx({ runId: undefined }));
    expect(missingRun.output).toContain('任务运行');
    expect(calls).toHaveLength(1);
    const offline = fakeClient({ browserObserve: unavailable as never });
    expect((await createBrowserObserveTool(offline.client).run({}, ctx())).output).toContain('纯 Web 模式');
  });

  it('v7.10 R1-5：只读工具经统一规范化补默认，模型伪造 runId/受信任字段被拒绝', async () => {
    const { client, calls } = fakeClient();
    const read = createBrowserReadTool(client);
    await expect(read.run({ runId: 'forged' }, ctx())).rejects.toThrow();
    await expect(read.run({ maxChars: 10, ticketId: 'forged' }, ctx())).rejects.toThrow();
    expect(calls).toHaveLength(0);
    await read.run({}, ctx());
    expect(calls[0]).toEqual({ route: 'read', args: { runId: 'run-1', maxChars: 8000 } });
    const observe = createBrowserObserveTool(client);
    await observe.run({}, ctx());
    expect(calls[1]).toEqual({ route: 'observe', args: { runId: 'run-1', maxElements: 80 } });
    const open = createBrowserOpenTool(client);
    await expect(open.run({ url: 'https://8.8.8.8', allowDomains: [] }, ctx())).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it('完整工具组包含七个浏览器工具', () => {
    const { client } = fakeClient();
    expect(createBrowserTools(client).map((tool) => tool.name)).toEqual([
      'browser_open',
      'browser_read',
      'browser_snapshot',
      'browser_observe',
      'browser_click',
      'browser_type',
      'browser_close',
    ]);
  });

  it('v7.10 R1-4：browser 写工具均为 danger，只读工具保持 read', () => {
    const tools = createBrowserTools(fakeClient().client);
    const permissionOf = (name: string) => tools.find((tool) => tool.name === name)?.permission;
    for (const name of ['browser_open', 'browser_click', 'browser_type', 'browser_close']) {
      expect(permissionOf(name)).toBe('danger');
    }
    for (const name of ['browser_read', 'browser_snapshot', 'browser_observe']) {
      expect(permissionOf(name)).toBe('read');
    }
  });
});
