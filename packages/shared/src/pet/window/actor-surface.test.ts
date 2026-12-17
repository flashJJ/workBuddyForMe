import { describe, expect, it } from 'vitest';
import {
  ACTOR_SURFACES,
  ACTOR_STATE_AXES,
  ACTOR_SURFACE_BOUNDARIES,
  surfaceForVoiceRole,
  surfaceOwnsAxis,
  surfaceWindowRelation,
  surfacesShareVoiceOutlet,
  type ActorSurface,
} from './actor-surface';
import { VOICE_WINDOW_ROLES } from './voice-outlet';

describe('v7.71 U6-1：跨窗演员上下文与互斥表', () => {
  it('stage 与 pet 窗口互斥且对称；其他表面组合允许共存', () => {
    expect(surfaceWindowRelation('stage', 'pet')).toBe('exclusive');
    expect(surfaceWindowRelation('pet', 'stage')).toBe('exclusive');
    for (const a of ACTOR_SURFACES) {
      expect(surfaceWindowRelation(a, a)).toBe('coexist');
      for (const b of ACTOR_SURFACES) {
        if ((a === 'stage' && b === 'pet') || (a === 'pet' && b === 'stage')) continue;
        expect(surfaceWindowRelation(a, b)).toBe('coexist');
      }
    }
  });

  it('语音出口只在 main-chat / pet-chat / stage 之间互斥，pet 是中继瘦终端', () => {
    expect(surfacesShareVoiceOutlet('stage', 'pet-chat')).toBe(true);
    expect(surfacesShareVoiceOutlet('main-chat', 'stage')).toBe(true);
    expect(surfacesShareVoiceOutlet('main-chat', 'pet-chat')).toBe(true);
    expect(surfacesShareVoiceOutlet('pet', 'stage')).toBe(false);
    expect(surfacesShareVoiceOutlet('pet', 'main-chat')).toBe(false);
    expect(surfacesShareVoiceOutlet('stage', 'stage')).toBe(false);
    expect(ACTOR_SURFACE_BOUNDARIES.pet.relayTarget).toBe(true);
    expect(ACTOR_SURFACE_BOUNDARIES.pet.voiceOutlet).toBe(false);
  });

  it('四轴独立：focus 只归 stage，attention 只归 pet，chat 不拥有焦点或注视', () => {
    expect([...ACTOR_STATE_AXES]).toEqual(['focus', 'speaker', 'speech', 'attention']);
    for (const surface of ACTOR_SURFACES) {
      expect(surfaceOwnsAxis(surface, 'focus')).toBe(surface === 'stage');
      expect(surfaceOwnsAxis(surface, 'attention')).toBe(surface === 'pet');
      expect(surfaceOwnsAxis(surface, 'speech')).toBe(true);
    }
  });

  it('语音窗口角色与演员表面一一对应，覆盖全部角色', () => {
    expect(VOICE_WINDOW_ROLES).toEqual(['main', 'pet-chat', 'stage']);
    expect(surfaceForVoiceRole('main')).toBe('main-chat');
    expect(surfaceForVoiceRole('pet-chat')).toBe('pet-chat');
    expect(surfaceForVoiceRole('stage')).toBe('stage');
    const surfaces = new Set<ActorSurface>(VOICE_WINDOW_ROLES.map(surfaceForVoiceRole));
    expect(surfaces.size).toBe(VOICE_WINDOW_ROLES.length);
  });
});
