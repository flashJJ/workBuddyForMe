import { describe, expect, it } from 'vitest';
import {
  sanitizePetComfortSettings,
  sanitizePetFirstInteraction,
  sanitizePetPresenceEvent,
  sanitizePetPresenceSettings,
  sanitizePetPrivacyMode,
} from './presence';

describe('pet presence sanitize（v5.6 IPC 边界）', () => {
  it('合法 presence 事件通过，非法枚举/越界强度丢弃', () => {
    expect(
      sanitizePetPresenceEvent({ state: 'working', since: 123.4, intensity: 2 }),
    ).toEqual({ state: 'working', since: 123, intensity: 1, typing: false });
    expect(
      sanitizePetPresenceEvent({ state: 'active', since: 1, intensity: 0.5, typing: true }),
    ).toEqual({ state: 'active', since: 1, intensity: 0.5, typing: true });
    expect(
      sanitizePetPresenceEvent({ state: 'active', since: 1, intensity: 0.5, activity: 'mouse' }),
    ).toEqual({ state: 'active', since: 1, intensity: 0.5, typing: false, activity: 'mouse' });
    expect(
      sanitizePetPresenceEvent({ state: 'active', since: 1, intensity: 0.5, activity: 'keys' }),
    ).toEqual({ state: 'active', since: 1, intensity: 0.5, typing: false });
    expect(sanitizePetPresenceEvent({ state: 'busy', since: 1, intensity: 0.5 })).toBeNull();
    expect(sanitizePetPresenceEvent({ state: 'active', since: -1, intensity: 0.5 })).toBeNull();
    expect(sanitizePetPresenceEvent(null)).toBeNull();
  });

  it('presence 设置必须含布尔 enabled 与合法灵敏度', () => {
    expect(sanitizePetPresenceSettings({ enabled: true, sensitivity: 'high' })).toEqual({
      enabled: true,
      sensitivity: 'high',
      typingEnabled: false,
    });
    expect(
      sanitizePetPresenceSettings({ enabled: true, sensitivity: 'high', typingEnabled: true }),
    ).toEqual({ enabled: true, sensitivity: 'high', typingEnabled: true });
    expect(sanitizePetPresenceSettings({ enabled: 'yes', sensitivity: 'high' })).toBeNull();
    expect(sanitizePetPresenceSettings({ enabled: true, sensitivity: 'turbo' })).toBeNull();
  });

  it('隐私模式/首次互动/舒适参数按白名单收口', () => {
    expect(sanitizePetPrivacyMode('manual')).toBe('manual');
    expect(sanitizePetPrivacyMode('off')).toBe('off');
    expect(sanitizePetPrivacyMode('auto-extra')).toBeNull();

    expect(sanitizePetFirstInteraction({ at: 10.6, kind: 'touch' })).toEqual({
      at: 11,
      kind: 'touch',
    });
    expect(sanitizePetFirstInteraction({ at: 10, kind: 'voice' })).toBeNull();

    expect(sanitizePetComfortSettings({ scale: 2, opacity: 0, quiet: 1 })).toEqual({
      scale: 1.5,
      opacity: 0.2,
      quiet: false,
    });
    expect(sanitizePetComfortSettings({ scale: 1, opacity: 1 })).toEqual({
      scale: 1,
      opacity: 1,
      quiet: false,
    });
    // v7.64：桌宠大小档位白名单，非法档位丢弃且不污染旧字段
    expect(sanitizePetComfortSettings({ scale: 1, opacity: 1, quiet: false, size: 'lg' })).toEqual({
      scale: 1,
      opacity: 1,
      quiet: false,
      size: 'lg',
    });
    expect(sanitizePetComfortSettings({ scale: 1, opacity: 1, size: 'giant' })).toEqual({
      scale: 1,
      opacity: 1,
      quiet: false,
    });
  });
});
