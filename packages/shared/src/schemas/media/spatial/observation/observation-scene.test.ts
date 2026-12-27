import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  OBSERVATION_AUDIT_RING_MAX,
  OBSERVATION_INTERVAL_DEFAULT_SEC,
  OBSERVATION_INTERVAL_MAX_SEC,
  OBSERVATION_INTERVAL_MIN_SEC,
  OBSERVATION_INTERVAL_PRESETS_SEC,
  OBSERVATION_PROACTIVE_MIN_INTERVAL_MS,
  OBSERVATION_RUNTIME_REASON_TOKENS,
  OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS,
  OBSERVATION_SCENE_TTL_MS,
  OBSERVATION_TARGET_MAX,
  classifyVisionProvider,
  createObservationFingerprint,
  decideObservationSurface,
  isLocalVisionProvider,
  isObservationAuditToken,
  normalizeObservationIntervalSec,
  observationRuntimeStatusSchema,
  observationSceneSummarySchema,
  sanitizeObservationSceneSummary,
} from '../observation-scene';

function scene(overrides: Record<string, unknown> = {}) {
  return {
    at: 10_000,
    source: 'screenshot' as const,
    provider: 'local' as const,
    fingerprint: 'obs:abc123',
    summary: '错误对话框提示保存失败',
    salience: 'normal' as const,
    sensitive: false,
    targets: [],
    ...overrides,
  };
}

describe('v7.67 observation scene contract', () => {
  it('冻结常量与间隔归一：合法整数保留，缺省/非法/越界回落默认 300 秒', () => {
    expect(OBSERVATION_INTERVAL_MIN_SEC).toBe(60);
    expect(OBSERVATION_INTERVAL_MAX_SEC).toBe(86_400);
    expect(OBSERVATION_INTERVAL_DEFAULT_SEC).toBe(300);
    expect(OBSERVATION_INTERVAL_PRESETS_SEC).toEqual([120, 300, 900, 1800]);
    expect(OBSERVATION_SCENE_TTL_MS).toBe(120_000);
    expect(OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS).toBe(600_000);
    expect(OBSERVATION_PROACTIVE_MIN_INTERVAL_MS).toBe(300_000);
    expect(OBSERVATION_AUDIT_RING_MAX).toBe(64);
    expect(OBSERVATION_TARGET_MAX).toBe(8);

    expect(normalizeObservationIntervalSec(60)).toBe(60);
    expect(normalizeObservationIntervalSec(86_400)).toBe(86_400);
    expect(normalizeObservationIntervalSec(undefined)).toBe(300);
    for (const invalid of [59, 60.5, 86_401, Number.NaN, Number.POSITIVE_INFINITY, '300', null]) {
      expect(normalizeObservationIntervalSec(invalid)).toBe(300);
    }
    for (const token of OBSERVATION_RUNTIME_REASON_TOKENS) {
      expect(isObservationAuditToken(token)).toBe(true);
      expect(isObservationAuditToken(`bad token ${token}`)).toBe(false);
    }
  });

  it('视觉 provider 保守分类：Ollama/本地私网 openai-compatible 为 local，其余或无法判定为 cloud', () => {
    expect(classifyVisionProvider({ type: 'ollama' })).toBe('local');
    expect(classifyVisionProvider({ type: 'ollama', baseUrl: 'http://127.0.0.1:11434' })).toBe('local');
    for (const baseUrl of [
      'http://localhost:11434/v1', 'http://127.0.0.1:8000/v1', 'http://[::1]:8000/v1',
      'http://10.1.2.3:8000', 'http://192.168.1.20:8000/v1', 'http://172.16.0.5:8000',
      'http://172.31.255.1:8000',
    ]) {
      expect(classifyVisionProvider({ type: 'openai-compatible', baseUrl })).toBe('local');
    }
    for (const baseUrl of [
      'https://api.openai.com/v1', 'https://example.com/v1', 'http://8.8.8.8:8000',
      'http://172.32.0.1:8000', 'http://192.169.0.1:8000', 'not a url',
    ]) {
      expect(classifyVisionProvider({ type: 'openai-compatible', baseUrl })).toBe('cloud');
    }
    expect(classifyVisionProvider({ type: 'openai-compatible' })).toBe('cloud');
    expect(classifyVisionProvider({ type: 'anthropic', baseUrl: 'http://127.0.0.1:8000' })).toBe('cloud');
    expect(classifyVisionProvider(null)).toBe('cloud');
    expect(isLocalVisionProvider({ type: 'openai-compatible', baseUrl: 'http://192.168.0.2:8000/v1' }))
      .toBe(true);
    expect(isLocalVisionProvider({ type: 'openai-compatible', baseUrl: 'https://api.example.com' }))
      .toBe(false);
  });

  it('场景摘要 strict schema 只允许白名单字段，禁用标题/正文/URL/路径/截图字段', () => {
    expect(observationSceneSummarySchema.safeParse(scene()).success).toBe(true);
    for (const forbidden of ['title', 'content', 'url', 'path', 'imageBase64', 'clipboard']) {
      expect(observationSceneSummarySchema.safeParse({ ...scene(), [forbidden]: 'secret' }).success)
        .toBe(false);
    }
  });

  it('运行态状态契约默认未配置/未知权限且 strict 拒绝未知字段与非法 token', () => {
    expect(observationRuntimeStatusSchema.safeParse(DEFAULT_OBSERVATION_RUNTIME_STATUS).success)
      .toBe(true);
    expect(DEFAULT_OBSERVATION_RUNTIME_STATUS).toMatchObject({
      model: { provider: 'none' }, permission: 'unknown', paused: false, active: false, audits: [],
    });
    expect(observationRuntimeStatusSchema.safeParse({
      ...DEFAULT_OBSERVATION_RUNTIME_STATUS, active: true,
      model: { provider: 'local', modelName: 'qwen2.5vl' },
      audits: [{ at: 1000, kind: 'uia_tree', allowed: true, reason: 'user-once', result: 'success' }],
    }).success).toBe(true);
    expect(observationRuntimeStatusSchema.safeParse({
      ...DEFAULT_OBSERVATION_RUNTIME_STATUS, extra: true,
    }).success).toBe(false);
    expect(observationRuntimeStatusSchema.safeParse({
      ...DEFAULT_OBSERVATION_RUNTIME_STATUS,
      audits: [{ at: 1, kind: 'window title', allowed: true, reason: 'bad token', result: 'success' }],
    }).success).toBe(false);
  });

  it('sanitize 裁剪超长文本、过滤非法目标、丢弃未知字段并重算非法指纹', () => {
    const raw = {
      ...scene(),
      summary: `${'长'.repeat(400)}`,
      extra: 'drop-me',
      title: 'secret window title',
      fingerprint: 'BAD TOKEN',
      targets: [
        { label: '很长的按钮'.repeat(20), ref: ' target-1 ', confidence: 1.7, extra: 'x' },
        { label: '坏矩形', rect: { x: -1, y: 0, width: 10, height: 10 } },
        { label: '', ref: '' },
        ...Array.from({ length: 10 }, (_, index) => ({ label: `目标${index}` })),
      ],
      suggestion: { kind: 'explain', text: '建议'.repeat(100), extra: 'x' },
    };
    const safe = sanitizeObservationSceneSummary(raw);
    expect(safe).not.toBeNull();
    expect(safe!.summary.length).toBeLessThanOrEqual(280);
    expect(safe!.targets).toHaveLength(OBSERVATION_TARGET_MAX);
    expect(safe!.targets[0]).toMatchObject({ ref: 'target-1', confidence: 1 });
    expect(safe!.targets[0]!.label!.length).toBeLessThanOrEqual(40);
    expect(safe!.suggestion?.text.length).toBeLessThanOrEqual(120);
    expect(safe!.fingerprint).toMatch(/^[a-z0-9:-]{1,64}$/);
    const serialized = JSON.stringify(safe);
    for (const dropped of ['drop-me', 'secret window title', 'extra']) {
      expect(serialized).not.toContain(dropped);
    }

    expect(sanitizeObservationSceneSummary(null)).toBeNull();
    expect(sanitizeObservationSceneSummary({ ...scene(), summary: '   ' })).toBeNull();
    expect(sanitizeObservationSceneSummary({ ...scene(), source: 'video' })).toBeNull();
    expect(sanitizeObservationSceneSummary({ ...scene(), at: -1 })).toBeNull();
  });

  it('指纹稳定去重、归一空白且不回显原文', () => {
    const a = createObservationFingerprint({
      source: 'screenshot',
      summary: '保存失败  请重试',
      displayId: 'screen-1',
      targets: [{ ref: 'target-1', rect: { x: 1, y: 2, width: 3, height: 4 } }],
    });
    const b = createObservationFingerprint({
      source: 'screenshot',
      summary: ' 保存失败 请重试 ',
      displayId: 'screen-1',
      targets: [{ ref: 'target-1', rect: { x: 1, y: 2, width: 3, height: 4 } }],
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-z0-9:-]{1,64}$/);
    expect(a).not.toContain('保存失败');
    expect(createObservationFingerprint({
      source: 'screenshot', summary: '保存失败 请重试', displayId: 'screen-2',
    })).not.toBe(a);
    expect(createObservationFingerprint({
      source: 'uia', summary: '保存失败 请重试', displayId: 'screen-1',
    })).not.toBe(a);
    expect(createObservationFingerprint({
      source: 'screenshot', summary: '其他画面', displayId: 'screen-1',
    })).not.toBe(a);
  });

  it('回应门控：过期/敏感/低重要度/让位项优先，冷却在边界放行', () => {
    const now = 10_000;
    expect(decideObservationSurface({ scene: scene({ salience: 'high' }), now }))
      .toEqual({ surface: true, reason: 'high' });
    expect(decideObservationSurface({ scene: scene(), now }))
      .toEqual({ surface: true, reason: 'normal' });
    expect(decideObservationSurface({ scene: scene({ salience: 'low' }), now }))
      .toEqual({ surface: false, reason: 'low' });
    expect(decideObservationSurface({ scene: scene({ sensitive: true }), now }))
      .toEqual({ surface: false, reason: 'sensitive' });
    expect(decideObservationSurface({ scene: scene(), now: now + OBSERVATION_SCENE_TTL_MS }))
      .toEqual({ surface: true, reason: 'normal' });
    expect(decideObservationSurface({ scene: scene(), now: now + OBSERVATION_SCENE_TTL_MS + 1 }))
      .toEqual({ surface: false, reason: 'expired' });
    expect(decideObservationSurface({ scene: scene(), now: now - 1 }))
      .toEqual({ surface: false, reason: 'expired' });
    expect(decideObservationSurface({ scene: scene(), now, quiet: true }).reason).toBe('quiet');
    expect(decideObservationSurface({ scene: scene(), now, typing: true }).reason).toBe('typing');
    expect(decideObservationSurface({ scene: scene(), now, meeting: true }).reason).toBe('meeting');
    expect(decideObservationSurface({ scene: scene(), now, fullscreen: true }).reason).toBe('fullscreen');
    expect(decideObservationSurface({ scene: scene(), now, privacy: true }).reason).toBe('privacy');
    expect(decideObservationSurface({ scene: scene(), now, userPaused: true }).reason).toBe('user-paused');
    expect(decideObservationSurface({ scene: scene(), now, occupied: true }).reason).toBe('occupied');
    expect(decideObservationSurface({
      scene: scene(), now, lastFingerprintAt: now - OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS + 1,
    })).toEqual({ surface: false, reason: 'cooldown-fingerprint' });
    expect(decideObservationSurface({
      scene: scene(), now, lastFingerprintAt: now - OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS,
    })).toEqual({ surface: true, reason: 'normal' });
    expect(decideObservationSurface({
      scene: scene(), now, lastProactiveAt: now - OBSERVATION_PROACTIVE_MIN_INTERVAL_MS + 1,
    })).toEqual({ surface: false, reason: 'cooldown-global' });
    expect(decideObservationSurface({
      scene: scene(), now, lastProactiveAt: now - OBSERVATION_PROACTIVE_MIN_INTERVAL_MS,
    })).toEqual({ surface: true, reason: 'normal' });
    expect(decideObservationSurface({
      scene: scene({ sensitive: true }), now, quiet: true, lastFingerprintAt: now,
    }).reason).toBe('sensitive');
    expect(decideObservationSurface({
      scene: scene(), now, typing: true, lastFingerprintAt: now,
    }).reason).toBe('typing');
  });
});
