'use client';

import * as React from 'react';
import { applySinkId, audioDirector, type SinkIdTarget } from '../audio';
import { clampMusicVolume } from './music-tracks';

/**
 * v4.2：把全局音乐注册为 `music` sink。
 * 音量 = 本地音量 × 导演系数；背景互斥时暂停，解锁回调负责重试播放。
 */
export function useMusicAudioSink(
  audioRef: React.RefObject<HTMLAudioElement | null>,
  volume: number,
  playing: boolean,
): void {
  const volumeRef = React.useRef(volume);
  const playingRef = React.useRef(playing);
  volumeRef.current = volume;
  playingRef.current = playing;

  React.useEffect(() => {
    const audio = audioRef.current;
    const unregister = audioDirector.registerSink('music', {
      setGain(gain) {
        if (audioRef.current) audioRef.current.volume = clampMusicVolume(volumeRef.current * gain);
      },
      setSuspended(suspended) {
        const el = audioRef.current;
        if (!el) return;
        if (suspended) {
          el.pause();
          return;
        }
        if (playingRef.current) void el.play().catch(() => { /* 忽略：自动播放被策略拦截，等待下一次用户手势解锁 */ });
      },
      setOutputDevice(deviceId) {
        void applySinkId(audioRef.current as unknown as SinkIdTarget | null, deviceId);
      },
    });
    const unregisterUnlock = audioDirector.registerUnlock(() => {
      const el = audioRef.current;
      if (el && playingRef.current && el.paused) void el.play().catch(() => { /* 忽略：手势解锁后重试播放仍失败时保持静音，不打断 UI */ });
    });
    audioDirector.setBackground('music');
    return () => {
      unregister();
      unregisterUnlock();
      audioDirector.setBackground(null);
      audio?.pause();
    };
  }, [audioRef]);
}
