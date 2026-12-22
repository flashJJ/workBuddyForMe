import { vi } from 'vitest';
import {
  buildPetCapabilityManifest,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetPerformanceReceipt,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
import type { PetChannelClient } from '../../../pet/channel-client';

export const STATUS: PetStatusResponse = {
  open: true,
  modelId: 'haru',
  presenceEnabled: false,
  presencePaused: false,
};

export const RECEIPT: PetPerformanceReceipt = {
  requestId: 'mcp-1',
  status: 'completed',
  ok: true,
  startedAt: 1_000,
  finishedAt: 1_500,
};

export const MANIFEST = buildPetCapabilityManifest({
  motions: [{ id: 'motion.wave', durationMs: 2_000 }],
  poses: ['pose.bow'],
  props: [],
  scenes: [],
  stage: {
    camera: ['wide'],
    lighting: ['warm'],
    slots: ['center'],
    defaultMoveDurationMs: 1_200,
  },
});

export function fakeClient(overrides: Partial<PetChannelClient> = {}): PetChannelClient {
  const command = vi.fn(async (request: PetCommandRequest): Promise<PetCommandResponse> => {
    if (request.action === 'perform') {
      return { ok: true, open: true, modelId: 'haru', receipt: RECEIPT };
    }
    return { ok: true, open: request.action !== 'close', modelId: 'haru' };
  });
  return {
    getInfo: () => ({ version: 1, url: 'http://127.0.0.1:1', token: 't', pid: 1, startedAt: '' }),
    getToken: () => 'token',
    status: async () => STATUS,
    command,
    ...overrides,
  };
}

export function textOf(result: { content: Array<{ text: string }> }): unknown {
  return JSON.parse(result.content[0]!.text);
}
