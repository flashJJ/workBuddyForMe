import { describe, expect, it } from 'vitest';
import type { ObservationAnalyzeRequest } from '@wbfm/shared/schemas';
import { createObservationAnalyzer, type ObservationVisionTarget } from '../index';

const request: ObservationAnalyzeRequest = {
  mode: 'scheduled',
  frame: {
    imageBase64: 'aGVsbG8=',
    mimeType: 'image/png',
    width: 10,
    height: 10,
    sourceWidth: 10,
    sourceHeight: 10,
    originX: 0,
    originY: 0,
    scaleFactor: 1,
  },
  settings: { petObservationEnabled: true, petObservationIntervalSec: 300, petObservationScreenshot: true },
};

const target: ObservationVisionTarget = {
  provider: {} as never,
  model: { id: 'm', providerId: 'p', modelId: 'mv', displayName: 'v', capabilities: ['vision'] } as never,
  kind: 'local',
  providerId: 'p',
};

describe('observation analyze timeout watchdog（v7.67 M5）', () => {
  it('provider 忽略 AbortSignal 一直挂起时，服务端仍在超时后返回 analysis-timeout 降级', async () => {
    const analyze = createObservationAnalyzer({}, {
      timeoutMs: 5,
      resolveTarget: () => target,
      invokeVision: () => new Promise(() => undefined),
    });
    const result = await analyze(request);
    expect(result.status).toBe('unavailable');
    expect(result.scene).toBeNull();
    expect(result.audit).toMatchObject({
      allowed: true,
      reason: 'analysis-timeout',
      result: 'unavailable',
    });
  });
});
