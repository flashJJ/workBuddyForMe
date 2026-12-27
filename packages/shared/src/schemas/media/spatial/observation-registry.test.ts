import { describe, expect, it } from 'vitest';
import {
  evaluateObservationRequest,
  observationAuditEvent,
} from './observation-policy';
import { SpatialTargetRegistry } from './target-registry';
import { resolveApproachAnchor, type ApproachAnchorOptions } from './approach-anchor';
import { DEFAULT_VOICE_SETTINGS, voiceSettingsUpdateSchema } from '../voice';
import { zhCN } from '../../../i18n/zh-CN';
import { enUS } from '../../../i18n/en-US';
import type { SpatialTarget } from './target';

const identity = {
  provider: 'uia' as const, windowHandle: '0xABC', processId: 42, uiaPath: 'window/button/1',
};
const display = {
  displayId: 'screen-1', geometryVersion: 3, scaleFactor: 1.5,
  workAreaDip: { x: 0, y: 0, width: 1280, height: 720 },
};
const rect = {
  space: 'dipGlobal' as const, x: 600, y: 250, width: 100, height: 36,
  displayId: display.displayId, scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};
function target(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 1, providerIdentity: identity,
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: rect, approachAnchor: null, observedAt: 1000, expiresAt: 5000,
    ...overrides,
  };
}
const anchorOptions: ApproachAnchorOptions = {
  display, petSize: { width: 270, height: 480 }, gapDip: 24, clearRadiusDip: 32,
  roamingAllowed: true, now: 1200,
};

describe('v7.9 observation policy', () => {
  it('默认只允许用户单次元数据/UIA；定时、截图、云端分别默认拒绝', () => {
    expect(evaluateObservationRequest({ kind: 'uia_tree', mode: 'user_once' })).toMatchObject({
      allowed: true, reason: 'user-once',
    });
    expect(evaluateObservationRequest({ kind: 'uia_tree', mode: 'scheduled' }).reason)
      .toBe('scheduled-disabled');
    expect(evaluateObservationRequest({ kind: 'screenshot', mode: 'user_once' }).reason)
      .toBe('screenshot-disabled');
    expect(evaluateObservationRequest({ kind: 'cloud_vision', mode: 'user_once' }).reason)
      .toBe('cloud-disabled');
  });

  it('60 秒下限与统一暂停上下文不可被设置绕过，审计不回显路径/标题/token', () => {
    expect(evaluateObservationRequest({
      kind: 'uia_tree', mode: 'scheduled',
      settings: { petObservationEnabled: true, petObservationIntervalSec: 30 },
    }).reason).toBe('interval-invalid');
    expect(evaluateObservationRequest({
      kind: 'uia_tree', mode: 'scheduled', settings: { petObservationEnabled: true },
      context: { meeting: true, locked: true },
    }).reason).toBe('locked');
    const event = observationAuditEvent({
      at: 1, provider: 'uia', kind: 'uia_tree', result: 'success',
      decision: { allowed: false, reason: 'meeting' },
    });
    expect(event).toEqual({ at: 1, provider: 'uia', kind: 'uia_tree', allowed: false,
      reason: 'meeting', result: 'success' });
    expect(JSON.stringify(observationAuditEvent({
      at: 1, provider: `C:\\secret token`, kind: 'uia_tree', result: 'success',
      decision: { allowed: true, reason: 'user-once' },
    }))).not.toContain('secret');
  });

  it('暂停上下文全部拒绝且互不绕过；定时间隔只接受 60–86400 整数', () => {
    const enabled = { petObservationEnabled: true, petObservationIntervalSec: 60 };
    const pauses = [
      [{ locked: true }, 'locked'], [{ sleeping: true }, 'sleeping'], [{ meeting: true }, 'meeting'],
      [{ fullscreen: true }, 'fullscreen'], [{ privacy: true }, 'privacy'],
      [{ userPaused: true }, 'user-paused'], [{ lowBattery: true }, 'low-battery'],
      [{ sensitiveApp: true }, 'sensitive-app'],
    ] as const;
    for (const [context, reason] of pauses) {
      expect(evaluateObservationRequest({ kind: 'uia_tree', mode: 'user_once', settings: enabled, context }))
        .toEqual({ allowed: false, reason });
      expect(evaluateObservationRequest({ kind: 'uia_tree', mode: 'scheduled', settings: enabled, context }))
        .toEqual({ allowed: false, reason });
    }
    expect(evaluateObservationRequest({ kind: 'uia_tree', mode: 'scheduled', settings: enabled }))
      .toEqual({ allowed: true, reason: 'scheduled' });
    expect(evaluateObservationRequest({
      kind: 'uia_tree', mode: 'scheduled',
      settings: { petObservationEnabled: true, petObservationIntervalSec: 86_400 },
    })).toEqual({ allowed: true, reason: 'scheduled' });
    for (const interval of [59, 59.5, 60.5, 86_401, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(evaluateObservationRequest({
        kind: 'uia_tree', mode: 'scheduled',
        settings: { petObservationEnabled: true, petObservationIntervalSec: interval },
      })).toEqual({ allowed: false, reason: 'interval-invalid' });
    }
  });

  it('截图/云端视觉双锁授权，不随后台开关自动放行，也不能绕过定时总开关或暂停', () => {
    expect(evaluateObservationRequest({
      kind: 'screenshot', mode: 'user_once', settings: { petObservationScreenshot: true },
    })).toEqual({ allowed: true, reason: 'user-once' });
    expect(evaluateObservationRequest({
      kind: 'cloud_vision', mode: 'user_once',
      settings: { petObservationScreenshot: true, petCloudVision: true },
    })).toEqual({ allowed: true, reason: 'user-once' });
    expect(evaluateObservationRequest({
      kind: 'cloud_vision', mode: 'user_once', settings: { petCloudVision: true },
    })).toEqual({ allowed: false, reason: 'screenshot-disabled' });
    expect(evaluateObservationRequest({
      kind: 'screenshot', mode: 'user_once', settings: { petCloudVision: true },
    })).toEqual({ allowed: false, reason: 'screenshot-disabled' });
    expect(evaluateObservationRequest({
      kind: 'cloud_vision', mode: 'user_once', settings: { petObservationScreenshot: true },
    })).toEqual({ allowed: false, reason: 'cloud-disabled' });
    expect(evaluateObservationRequest({
      kind: 'screenshot', mode: 'scheduled', settings: { petObservationScreenshot: true },
    })).toEqual({ allowed: false, reason: 'scheduled-disabled' });
    expect(evaluateObservationRequest({
      kind: 'cloud_vision', mode: 'scheduled', settings: { petCloudVision: true },
    })).toEqual({ allowed: false, reason: 'scheduled-disabled' });
    expect(evaluateObservationRequest({
      kind: 'screenshot', mode: 'user_once',
      settings: { petObservationScreenshot: true }, context: { privacy: true },
    })).toEqual({ allowed: false, reason: 'privacy' });
  });

  it('审计只保留安全 token，路径/URL/标题/token/正文无法经 provider 或 reason 回显', () => {
    const leaked = observationAuditEvent({
      at: 1, provider: 'C:\\secret\\note.txt https://x.test/?token=abc',
      kind: 'uia_tree', result: 'success',
      decision: { allowed: true, reason: 'window 标题 token=abc 正文' },
    });
    expect(leaked).toEqual({
      at: 1, provider: 'invalid-provider', kind: 'uia_tree', allowed: true,
      reason: 'invalid-reason', result: 'success',
    });
    const serialized = JSON.stringify(leaked);
    for (const secret of ['secret', 'token', 'https://', '正文', '标题']) {
      expect(serialized).not.toContain(secret);
    }
    expect(observationAuditEvent({
      at: Number.NaN, provider: 'uia', kind: 'uia_tree', result: 'success',
      decision: { allowed: false, reason: 'user-paused' },
    })).toEqual({
      at: null, provider: 'uia', kind: 'uia_tree', allowed: false,
      reason: 'user-paused', result: 'success',
    });
  });

  it('旧 voice 设置经默认合并后观察关闭，非法短间隔被 update schema 拒绝', () => {
    const parsed = { ...DEFAULT_VOICE_SETTINGS, ...voiceSettingsUpdateSchema.parse({}) };
    expect(parsed.petObservationEnabled).toBe(false);
    expect(parsed.petObservationScreenshot).toBe(false);
    expect(parsed.petCloudVision).toBe(false);
    expect(parsed.petObservationIntervalSec).toBe(300);
    expect(voiceSettingsUpdateSchema.safeParse({ petObservationIntervalSec: 10 }).success).toBe(false);
    expect(voiceSettingsUpdateSchema.safeParse({ petObservationIntervalSec: 60.5 }).success).toBe(false);
    expect(voiceSettingsUpdateSchema.safeParse({ petObservationIntervalSec: 86_401 }).success).toBe(false);
    expect(zhCN.voiceObservation.title).toBeTruthy();
    expect(enUS.voiceObservation?.title).toBeTruthy();
  });
});

describe('SpatialTargetRegistry generation', () => {
  it('同 ID 更新必须递增 generation 且 provider 身份不变，旧晚到不能覆盖', () => {
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(target(), 1000).ok).toBe(true);
    expect(registry.upsert(target({ observedAt: 1100 }), 1100)).toMatchObject({
      ok: false, reason: 'stale-generation',
    });
    expect(registry.upsert(target({
      observationGeneration: 2,
      providerIdentity: { ...identity, uiaPath: 'window/button/2' },
    }), 1200)).toMatchObject({ ok: false, reason: 'identity-conflict' });
    expect(registry.upsert(target({
      observationGeneration: 2, observedAt: 1100, expiresAt: 6000,
      targetRect: { ...rect, x: 620, observedAt: 1100 },
    }), 1200).ok).toBe(true);
    expect(registry.get('target-1', 1, 1200)).toBeNull();
    expect(registry.get('target-1', 2, 1200)?.targetRect?.x).toBe(620);
  });

  it('TTL 后不可读取/列出，remove 必须匹配当前 generation', () => {
    const registry = new SpatialTargetRegistry();
    registry.upsert(target(), 1000);
    expect(registry.remove('target-1', 0)).toBe(false);
    expect(registry.get('target-1', 1, 5000)).toBeNull();
    expect(registry.size).toBe(0);
    registry.clear();
    registry.upsert(target(), 1000);
    expect(registry.remove('target-1', 1)).toBe(true);
    expect(registry.size).toBe(0);
  });

  it('返回快照不可延长 TTL；旧 generation 的 remove 不能删除新目标', () => {
    const registry = new SpatialTargetRegistry();
    const inserted = registry.upsert(target(), 1000);
    if (!inserted.ok) throw new Error('insert failed');
    inserted.target.expiresAt = Number.MAX_SAFE_INTEGER;
    expect(registry.get('target-1', 1, 5000)).toBeNull();
    registry.upsert(target({ observationGeneration: 2, observedAt: 1100, expiresAt: 6000 }), 1200);
    expect(registry.remove('target-1', 1)).toBe(false);
    expect(registry.get('target-1', 2, 1200)).not.toBeNull();
    const listed = registry.list(1200);
    listed[0]!.observationGeneration = 99;
    expect(registry.list(1200)[0]!.observationGeneration).toBe(2);
  });

  it('TTL 删除目标内容后，旧代际晚到仍不能复活；clear 才重置高水位', () => {
    const registry = new SpatialTargetRegistry();
    registry.upsert(target(), 1000);
    expect(registry.get('target-1', 1, 5000)).toBeNull();
    expect(registry.upsert(target({ observedAt: 1100 }), 5100)).toMatchObject({
      ok: false, reason: 'stale-generation',
    });
    expect(registry.size).toBe(0);
    registry.clear();
    expect(registry.upsert(target({ observedAt: 5200, expiresAt: 9000 }), 5200).ok).toBe(true);
  });
});

describe('ApproachAnchorResolver', () => {
  it('可达锚点在底部工作区且避开目标，携带目标 generation；no-go 不请求移动', () => {
    const plan = resolveApproachAnchor(target(), anchorOptions);
    expect(plan.status).toBe('reachable');
    expect(plan.movement).toMatchObject({ required: true, observationGeneration: 1 });
    expect(plan.anchor).toMatchObject({ space: 'dipGlobal', displayId: 'screen-1',
      geometryVersion: 3 });
    expect(plan.anchor!.y).toBe(display.workAreaDip.height - 32);
    const noGo = resolveApproachAnchor(target(), { ...anchorOptions, roamingAllowed: false });
    expect(noGo).toMatchObject({ status: 'look_in_place', movement: { required: false } });
    expect(noGo.anchor).toBeNull();
    // 只读接近仍要求 actionable=true，避免把未确认/仅展示矩形直接升级为移动目标。
    expect(resolveApproachAnchor(target({ actionable: false }), anchorOptions).status).toBe('unavailable');
  });

  it('多义/低置信/过期/非 DIP 或跨代际目标不生成可信移动锚点', () => {
    expect(resolveApproachAnchor(target({ verificationState: 'needs_confirmation' }), anchorOptions).status)
      .toBe('needs_confirmation');
    expect(resolveApproachAnchor(target({ confidence: 0.3 }), anchorOptions).status)
      .toBe('needs_confirmation');
    const expired = resolveApproachAnchor(target(), { ...anchorOptions, now: 5000 });
    expect(expired.status).toBe('unavailable');
    if (expired.status === 'reachable') throw new Error('expected expired');
    expect(expired.reason).toBe('target-expired');
    expect(resolveApproachAnchor(target({
      targetRect: { ...rect, space: 'physicalGlobal' },
    }), anchorOptions).status).toBe('unavailable');
    const crossGeneration = resolveApproachAnchor(target(), {
      ...anchorOptions, display: { ...display, geometryVersion: 4 },
    });
    expect(crossGeneration.status).toBe('unavailable');
    if (crossGeneration.status === 'reachable') throw new Error('expected unavailable');
    expect(crossGeneration.reason).toBe('target-unverified');
  });
});
