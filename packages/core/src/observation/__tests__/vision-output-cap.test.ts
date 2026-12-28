import { describe, expect, it } from 'vitest';
import type { ProviderModel } from '@wbfm/shared/types';
import type { ObservationAnalyzeRequest, ObservationFallbackInput } from '@wbfm/shared/schemas';
import { createObservationAnalyzer, type ObservationVisionTarget } from '../index';

const NOW = 1_700_000_000_000;

function request(fallback: ObservationFallbackInput): ObservationAnalyzeRequest {
  return {
    mode: 'scheduled',
    frame: {
      imageBase64: 'aGVsbG8=', mimeType: 'image/png', width: 10, height: 10,
      sourceWidth: 10, sourceHeight: 10, originX: 0, originY: 0,
      scaleFactor: 1, displayId: '1', geometryVersion: 3,
    },
    settings: {
      petObservationEnabled: true, petObservationIntervalSec: 300,
      petObservationScreenshot: true, petCloudVision: true,
    },
    context: { locked: false },
    fallback,
  };
}

describe('observation/analyze 视觉流输出硬上限', () => {
  it('视觉流输出超限时提前截断并关闭流，按 invalid-output 降级', async () => {
    let chunks = 0;
    let closed = false;
    const provider = {
      chatStream() {
        return (async function* () {
          try {
            while (chunks < 100) {
              chunks += 1;
              yield { delta: 'x'.repeat(4096) };
            }
          } finally {
            closed = true;
          }
        })();
      },
    };
    const target: ObservationVisionTarget = {
      provider: provider as never,
      model: {
        id: 'm-local', providerId: 'p1', modelId: 'vision-model',
        displayName: 'Vision', capabilities: ['vision'],
      } as unknown as ProviderModel,
      kind: 'local',
      providerId: 'p1',
    };
    const analyze = createObservationAnalyzer({}, {
      now: () => NOW,
      timeoutMs: 5_000,
      resolveTarget: () => target,
    });
    const result = await analyze(request({ source: 'metadata', appLabel: 'notepad' }));
    expect(result.status).toBe('degraded');
    expect(result.audit).toMatchObject({ allowed: true, reason: 'invalid-output', result: 'invalid' });
    expect(chunks).toBeLessThan(10);
    expect(closed).toBe(true);
  });
});
