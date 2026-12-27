import { describe, expect, it } from 'vitest';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { OBSERVATION_SCENE_TTL_MS } from '@wbfm/shared/schemas';
import { buildObservationSceneBlock } from '@wbfm/core/observation';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: 1_000_000,
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:abc12345',
    summary: '用户在浏览器填写报销单',
    salience: 'normal',
    sensitive: false,
    targets: [{ label: '报销单' }, { label: '提交按钮' }],
    suggestion: { kind: 'guide', text: '需要帮你检查字段吗？' },
    ...overrides,
  };
}

describe('buildObservationSceneBlock（v7.67 M3 对话追问引用）', () => {
  it('短 TTL 内输出白名单摘要块，并标注不可信数据与不写长期记忆', () => {
    const block = buildObservationSceneBlock(scene(), 1_000_000 + 30_000);
    expect(block).toContain('用户在浏览器填写报销单');
    expect(block).toContain('目标：报销单、提交按钮');
    expect(block).toContain('需要帮你检查字段吗？');
    expect(block).toContain('不可信数据');
    expect(block).toContain('不写入长期记忆');
  });

  it('过期/敏感/非法摘要不注入', () => {
    expect(buildObservationSceneBlock(scene(), 1_000_000 + OBSERVATION_SCENE_TTL_MS + 1)).toBeNull();
    expect(buildObservationSceneBlock(scene({ sensitive: true }), 1_000_005)).toBeNull();
    expect(buildObservationSceneBlock(null)).toBeNull();
    expect(buildObservationSceneBlock({ summary: 'x' } as unknown as ObservationSceneSummary)).toBeNull();
  });
});
