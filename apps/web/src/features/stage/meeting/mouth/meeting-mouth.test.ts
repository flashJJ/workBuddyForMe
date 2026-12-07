import { describe, expect, it, vi } from 'vitest';
import { stageMouthInput, type MeetingMouthState } from './meeting-mouth';

const base = {
  mode: 'meeting',
  sound: true,
  slot: 'left' as const,
  controllerSpeaking: true,
  controllerSpeech: true,
  voiceSpeaking: false,
  levelReader: () => 0.4,
  voiceLevel: () => 0.8,
};

const mouth: MeetingMouthState = { slot: 'left', fallback: false };

describe('会议口型归属', () => {
  it('TTS 合成等待期不使用模型正弦兜底，也不播放他席电平', () => {
    const result = stageMouthInput({ ...base, mouth });
    expect(result.speaking).toBe(false);
    expect(result.getLevel()).toBe(0);
    const other = stageMouthInput({ ...base, mouth, slot: 'right' });
    expect(other.speaking).toBe(false);
    expect(other.getLevel()).toBe(0);
  });

  it('真实播放时采用当前消息席位的 voice RMS', () => {
    const result = stageMouthInput({ ...base, mouth, voiceSpeaking: true });
    expect(result.speaking).toBe(true);
    expect(result.getLevel()).toBe(0.8);
  });

  it('仅失败 fallback 时使用文本正弦口型', () => {
    const result = stageMouthInput({ ...base, mouth: { slot: 'left', fallback: true } });
    expect(result.getLevel()).toBe(0.4);
  });

  it('关声或其他舞台模式沿用 controller speaker', () => {
    const muted = stageMouthInput({ ...base, sound: false, mouth });
    expect(muted.speaking).toBe(true);
    expect(muted.getLevel()).toBe(0.4);
    const theater = stageMouthInput({ ...base, mode: 'theater', sound: false, mouth });
    expect(theater.speaking).toBe(true);
    expect(vi.isMockFunction(base.levelReader)).toBe(false);
  });
});
