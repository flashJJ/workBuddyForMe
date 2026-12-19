import { describe, expect, it, vi } from 'vitest';
import type { BrowserObserveResponse } from '@wbfm/shared/schemas';
import { BrowserDomObservationProvider } from '../../../computer/browser-observation/provider';
import type { ComputerChannelClient } from '../../../computer/channel-client';
import type { ToolContext } from '../../types';
import { createBrowserObserveTool } from '../browser-observe-tool';

const ctx: ToolContext = { knowledgeBaseIds: [], retrieve: async () => [], runId: 'run-obs' };

function observeResponse(): BrowserObserveResponse {
  return {
    ok: true,
    frameId: 'main',
    pageGeneration: 2,
    coordinateMapping: 'screen',
    domain: 'example.test',
    elements: [{
      elementRef: 'g2:dddddddddddddddd',
      role: 'button',
      name: '提交',
      rect: { x: 1, y: 2, width: 30, height: 20 },
      visible: true,
      spatialRect: {
        space: 'dipGlobal', x: 10, y: 20, width: 30, height: 20,
        displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: 1000,
      },
    }],
  };
}

describe('v7.10 Task 4：browser_observe 结构化目标（仅服务端）', () => {
  it('登记到共享 registry 并返回 desktopObservation；文本输出不含目标 ID/代际', async () => {
    const client = {
      browserObserve: vi.fn(async () => observeResponse()),
    } as unknown as ComputerChannelClient;
    const provider = new BrowserDomObservationProvider({ now: () => 1000, ttlMs: 5000 });
    const tool = createBrowserObserveTool(client, provider);
    const result = await tool.run({ maxElements: 20 }, ctx);
    expect(result.ok).toBe(true);
    expect(result.desktopObservation?.targets).toHaveLength(1);
    const binding = result.desktopObservation!.targets[0]!;
    expect(binding.target).toMatchObject({
      kind: 'button',
      verificationState: 'verified',
      observationGeneration: 1,
      providerIdentity: {
        provider: 'browser-dom', runId: 'run-obs', frameId: 'main',
        elementRef: 'g2:dddddddddddddddd', pageGeneration: 2,
      },
    });
    expect(provider.registry.get(binding.target.targetId, 1, 1000)).not.toBeNull();
    expect(result.output).not.toContain(binding.target.targetId);
    expect(result.output).not.toContain('observationGeneration');
  });

  it('未注入 provider 时保持原行为（无 desktopObservation）', async () => {
    const client = {
      browserObserve: vi.fn(async () => observeResponse()),
    } as unknown as ComputerChannelClient;
    const result = await createBrowserObserveTool(client).run({ maxElements: 20 }, ctx);
    expect(result.ok).toBe(true);
    expect(result.desktopObservation).toBeUndefined();
  });
});
