import { describe, expect, it } from 'vitest';
import type { ProviderRecord } from '@wbfm/database';
import type { ProviderModel } from '@wbfm/shared/types';
import {
  selectObservationVisionTarget,
  type ObservationVisionCandidate,
} from '../vision-target';

function model(id: string, providerId: string): ProviderModel {
  return {
    id,
    providerId,
    modelId: `model-${id}`,
    displayName: id,
    capabilities: ['vision'],
  } as unknown as ProviderModel;
}

function candidate(
  id: string,
  kind: 'local' | 'cloud',
  providerId = `p-${id}`,
): ObservationVisionCandidate {
  return {
    model: model(id, providerId),
    provider: { id: providerId, name: providerId, enabled: true } as unknown as ProviderRecord,
    kind,
  };
}

describe('observation/vision-target（v7.67 M2 本地优先解析）', () => {
  it('本地模型优先于云端，即使默认模型是云端', () => {
    const candidates = [candidate('cloud-1', 'cloud'), candidate('local-1', 'local')];
    expect(selectObservationVisionTarget(candidates, 'cloud-1')?.model.id).toBe('local-1');
  });

  it('同组内优先系统默认模型；无本地时回落云端并同样优先默认', () => {
    const candidates = [
      candidate('local-1', 'local'),
      candidate('local-2', 'local'),
      candidate('cloud-1', 'cloud'),
      candidate('cloud-2', 'cloud'),
    ];
    expect(selectObservationVisionTarget(candidates, 'local-2')?.model.id).toBe('local-2');
    expect(selectObservationVisionTarget([candidate('cloud-1', 'cloud'), candidate('cloud-2', 'cloud')], 'cloud-2')?.model.id)
      .toBe('cloud-2');
    expect(selectObservationVisionTarget([candidate('cloud-1', 'cloud')], 'missing')?.model.id).toBe('cloud-1');
  });

  it('无候选返回 null', () => {
    expect(selectObservationVisionTarget([], 'any')).toBeNull();
  });
});
