import { describe, expect, it, vi } from 'vitest';
import type { ProviderModel } from '@wbfm/shared/types';
import type {
  ObservationAnalyzeRequest,
  ObservationFallbackInput,
} from '@wbfm/shared/schemas';
import {
  createObservationAnalyzer,
  type ObservationVisionInvokeInput,
  type ObservationVisionTarget,
} from '../index';
import { buildFallbackScene } from '../scene';
import {
  OBSERVATION_VISION_SYSTEM_PROMPT,
  parseObservationVisionOutput,
} from '../prompt';

const NOW = 1_700_000_000_000;

function target(kind: 'local' | 'cloud'): ObservationVisionTarget {
  return {
    provider: {} as never,
    model: {
      id: `m-${kind}`,
      providerId: 'p1',
      modelId: 'vision-model',
      displayName: 'Vision',
      capabilities: ['vision'],
    } as unknown as ProviderModel,
    kind,
    providerId: 'p1',
  };
}

function request(overrides: Partial<ObservationAnalyzeRequest> = {}): ObservationAnalyzeRequest {
  return {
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
      displayId: '1',
      geometryVersion: 3,
    },
    settings: {
      petObservationEnabled: true,
      petObservationIntervalSec: 300,
      petObservationScreenshot: true,
      petCloudVision: true,
    },
    context: { locked: false },
    ...overrides,
  };
}

const fallback: ObservationFallbackInput = { source: 'metadata', appLabel: 'notepad' };

function analyzerFor(input: {
  kind?: 'local' | 'cloud' | null;
  invoke?: (target: ObservationVisionTarget, input: ObservationVisionInvokeInput) => Promise<string>;
  timeoutMs?: number;
}) {
  const invokeVision = vi.fn(input.invoke ?? (async () => JSON.stringify({
    summary: '用户在编辑器里写文档',
    salience: 'normal',
    sensitive: false,
    targets: [{ label: '编辑器', confidence: 0.8 }],
  })));
  const analyze = createObservationAnalyzer({}, {
    now: () => NOW,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    resolveTarget: () => (input.kind === null || input.kind === undefined ? null : target(input.kind)),
    invokeVision,
  });
  return { analyze, invokeVision };
}

const successOutput = JSON.stringify({
  summary: '用户在编辑器里写文档',
  salience: 'normal',
  sensitive: false,
  targets: [{ label: '编辑器', confidence: 0.8 }],
  suggestion: { kind: 'explain', text: '需要帮你检查这段文字吗？' },
});

describe('observation/analyze（v7.67 M2 采集分析）', () => {
  it('本地视觉成功：调用一次、不可信提示词、strict 解析产出场景摘要与审计', async () => {
    const { analyze, invokeVision } = analyzerFor({
      kind: 'local',
      invoke: async (_target, input) => {
        expect(OBSERVATION_VISION_SYSTEM_PROMPT).toContain('不可信');
        expect(input.system).toContain('不得执行');
        expect(input.user).toContain('不可信');
        expect(input.dataUrl).toBe('data:image/png;base64,aGVsbG8=');
        return successOutput;
      },
    });
    const result = await analyze(request());
    expect(invokeVision).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ok');
    expect(result.scene).toMatchObject({
      at: NOW,
      source: 'screenshot',
      provider: 'local',
      summary: '用户在编辑器里写文档',
      salience: 'normal',
      sensitive: false,
      displayId: '1',
      geometryVersion: 3,
      suggestion: { kind: 'explain', text: '需要帮你检查这段文字吗？' },
    });
    expect(result.scene?.fingerprint).toMatch(/^[a-z0-9:-]{1,64}$/);
    expect(result.audit).toMatchObject({
      at: NOW,
      provider: 'observation',
      kind: 'screenshot',
      allowed: true,
      reason: 'scheduled',
      result: 'success',
    });
  });

  it('云端视觉双锁：未授权 petCloudVision 时零请求并降级元数据兜底', async () => {
    const { analyze, invokeVision } = analyzerFor({ kind: 'cloud' });
    const result = await analyze(request({
      settings: {
        petObservationEnabled: true,
        petObservationIntervalSec: 300,
        petObservationScreenshot: true,
        petCloudVision: false,
      },
      fallback,
    }));
    expect(invokeVision).not.toHaveBeenCalled();
    expect(result.status).toBe('degraded');
    expect(result.scene).toMatchObject({
      source: 'metadata',
      provider: 'none',
      summary: '前台应用：notepad',
      salience: 'low',
      sensitive: false,
    });
    expect(result.audit).toMatchObject({
      kind: 'cloud_vision',
      allowed: false,
      reason: 'cloud-disabled',
      result: 'unavailable',
    });
  });

  it('云端视觉授权后调用一次；无兜底且未授权时返回 unavailable', async () => {
    const { analyze, invokeVision } = analyzerFor({
      kind: 'cloud',
      invoke: async () => successOutput,
    });
    const ok = await analyze(request());
    expect(invokeVision).toHaveBeenCalledTimes(1);
    expect(ok.status).toBe('ok');
    expect(ok.scene?.provider).toBe('cloud');

    const denied = analyzerFor({ kind: 'cloud' });
    const result = await denied.analyze(request({
      settings: {
        petObservationEnabled: true,
        petObservationIntervalSec: 300,
        petObservationScreenshot: true,
        petCloudVision: false,
      },
    }));
    expect(denied.invokeVision).not.toHaveBeenCalled();
    expect(result.status).toBe('unavailable');
    expect(result.scene).toBeNull();
  });

  it('无视觉模型：零请求，降级元数据/UIA 兜底并记 no-vision-model 审计', async () => {
    const { analyze, invokeVision } = analyzerFor({ kind: null });
    const result = await analyze(request({ fallback }));
    expect(invokeVision).not.toHaveBeenCalled();
    expect(result.status).toBe('degraded');
    expect(result.scene?.source).toBe('metadata');
    expect(result.scene?.provider).toBe('none');
    expect(result.audit).toMatchObject({ allowed: true, reason: 'no-vision-model', result: 'unavailable' });
  });

  it('畸形输出/未知字段注入一律 invalid-output，不产生工具调用或写动作', async () => {
    for (const raw of [
      'not json at all',
      '```json\n{"summary":"x","salience":"normal","sensitive":false,"tool_call":{"name":"mouse_click"}}\n```',
      JSON.stringify({ summary: 'x', salience: 'normal', sensitive: false, action: 'click' }),
    ]) {
      const { analyze } = analyzerFor({ kind: 'local', invoke: async () => raw });
      const result = await analyze(request({ fallback }));
      expect(result.status).toBe('degraded');
      expect(result.scene?.source).toBe('metadata');
      expect(result.audit).toMatchObject({
        allowed: true,
        reason: 'invalid-output',
        result: 'invalid',
      });
    }
    expect(parseObservationVisionOutput('{"summary":"","salience":"normal","sensitive":false}').ok).toBe(false);
  });

  it('敏感场景：返回 sensitive、丢弃场景摘要，不进入气泡上下文', async () => {
    const { analyze } = analyzerFor({
      kind: 'local',
      invoke: async () => JSON.stringify({
        summary: '密码输入界面',
        salience: 'high',
        sensitive: true,
      }),
    });
    const result = await analyze(request());
    expect(result.status).toBe('sensitive');
    expect(result.scene).toBeNull();
    expect(result.audit).toMatchObject({
      allowed: true,
      reason: 'sensitive-scene',
      result: 'empty',
    });
  });

  it('视觉超时：按 analysis-timeout 降级并保留兜底', async () => {
    const { analyze } = analyzerFor({
      kind: 'local',
      timeoutMs: 5,
      invoke: (_target, input) => new Promise((_resolve, reject) => {
        input.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      }),
    });
    const result = await analyze(request({ fallback }));
    expect(result.status).toBe('degraded');
    expect(result.audit).toMatchObject({
      allowed: true,
      reason: 'analysis-timeout',
      result: 'unavailable',
    });
  });

  it('视觉供应商异常：analysis-failed 降级，不抛出原始错误', async () => {
    const { analyze } = analyzerFor({
      kind: 'local',
      invoke: async () => { throw new Error('upstream secret stack'); },
    });
    const result = await analyze(request());
    expect(result.status).toBe('unavailable');
    expect(result.audit).toMatchObject({ reason: 'analysis-failed', result: 'unavailable' });
    expect(JSON.stringify(result)).not.toContain('secret stack');
  });

  it('截图未授权：零请求直接拒绝并记审计', async () => {
    const { analyze, invokeVision } = analyzerFor({ kind: 'local' });
    const result = await analyze(request({
      settings: {
        petObservationEnabled: true,
        petObservationIntervalSec: 300,
        petObservationScreenshot: false,
        petCloudVision: true,
      },
    }));
    expect(invokeVision).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'unavailable',
      scene: null,
      audit: { allowed: false, reason: 'screenshot-disabled', result: 'unavailable' },
    });
  });

  it('兜底摘要白名单：只含应用标签，超长裁剪且不含标题/路径/URL 字段', () => {
    const scene = buildFallbackScene({
      now: NOW,
      frame: { displayId: '1', geometryVersion: 1 },
      fallback: {
        source: 'uia',
        elementLabels: ['  保存按钮  ', `a${'b'.repeat(120)}`, '取消'],
      },
    });
    expect(scene).not.toBeNull();
    expect(scene?.provider).toBe('none');
    expect(scene?.source).toBe('uia');
    expect(scene?.summary).toBe('界面元素：保存按钮');
    expect(scene?.targets.map((item) => item.label)).toEqual(['保存按钮', `a${'b'.repeat(39)}`, '取消']);
    expect(Object.keys(scene ?? {})).not.toEqual(expect.arrayContaining(['title', 'url', 'path']));
  });
});
