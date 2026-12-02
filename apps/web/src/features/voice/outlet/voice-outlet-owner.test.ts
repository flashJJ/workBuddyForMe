import { describe, expect, it } from 'vitest';
import { resolveVoiceOwner } from './voice-outlet-owner';

describe('v6.4 M2：语音 owner 判定', () => {
  it('有桥时只有 ownerId 与本窗角色一致才是 owner', () => {
    expect(resolveVoiceOwner('main', 'main', true)).toBe(true);
    expect(resolveVoiceOwner('main', 'pet-chat', true)).toBe(false);
    expect(resolveVoiceOwner('pet-chat', 'pet-chat', true)).toBe(true);
    expect(resolveVoiceOwner('pet-chat', 'main', true)).toBe(false);
  });

  it('无桥（浏览器单窗）恒为 owner', () => {
    expect(resolveVoiceOwner('main', 'pet-chat', false)).toBe(true);
    expect(resolveVoiceOwner('pet-chat', 'main', false)).toBe(true);
  });
});
