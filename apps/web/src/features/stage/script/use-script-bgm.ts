'use client';

import * as React from 'react';
import { applySinkId, audioDirector, type SinkIdTarget } from '@/features/audio';
import { resolveScriptBgm, type ScriptSoundCue } from './script-bgm';

/**
 * v6.1 L5：剧本 BGM。
 *
 * - sound cue 到点换曲，单元素循环播放，基础音量取 cue.volume；
 * - 静音/导播 duck 走 AudioDirector 的 'music' sink，语音时自动压低；
 * - 暂停/模型未就绪/退出即停；自动播放被拦截时等首次手势重试。
 */
export function useScriptBgm(args: {
  enabled: boolean;
  playing: boolean;
  ready: boolean;
  cue: ScriptSoundCue | null;
}): void {
  const { enabled, playing, ready, cue } = args;
  const elRef = React.useRef<HTMLAudioElement | null>(null);
  const gainRef = React.useRef(1);
  const suspendedRef = React.useRef(false);
  const baseVolumeRef = React.useRef(0.3);
  const retryRef = React.useRef<() => void>(() => undefined);
  const pausedRef = React.useRef(true);
  pausedRef.current = !enabled || !playing || !ready;

  const applyVolume = React.useCallback(() => {
    const el = elRef.current;
    if (!el) return;
    el.volume = Math.min(1, Math.max(0, baseVolumeRef.current * gainRef.current));
  }, []);

  const tryPlay = React.useCallback(() => {
    const el = elRef.current;
    if (!el || !el.src || pausedRef.current || suspendedRef.current || gainRef.current <= 0) return;
    void el.play().catch(() => {
      // 自动播放策略：登记到 AudioDirector，首次手势后重试
      retryRef.current = () => {
        if (pausedRef.current) return;
        // 手势重试仍可能被策略拒绝（页面未聚焦等），留 warn 便于排查
        void el.play().catch((error: unknown) => {
          console.warn('[ScriptBgm] 手势重试播放失败', error);
        });
      };
    });
  }, []);

  // 导演 sink：静音/duck/输出设备
  React.useEffect(() => {
    const unregister = audioDirector.registerSink('music', {
      setGain: (gain) => {
        gainRef.current = gain;
        applyVolume();
      },
      setSuspended: (suspended) => {
        suspendedRef.current = suspended;
        if (suspended) elRef.current?.pause();
        else tryPlay();
      },
      setOutputDevice: (deviceId) => {
        void applySinkId(elRef.current as unknown as SinkIdTarget | null, deviceId);
      },
    });
    const unregisterUnlock = audioDirector.registerUnlock(() => retryRef.current());
    return () => {
      unregister();
      unregisterUnlock();
    };
  }, [applyVolume, tryPlay]);

  // 换曲：只在 key 变化时重播
  const cueKey = cue?.key;
  React.useEffect(() => {
    if (!cue) return;
    const track = resolveScriptBgm(cue.id);
    if (!track) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[ScriptBgm] 未登记的曲目:', cue.id);
      }
      return;
    }
    let el = elRef.current;
    if (!el) {
      el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      elRef.current = el;
      void applySinkId(el as unknown as SinkIdTarget, audioDirector.getOutputDevice());
    }
    baseVolumeRef.current = Math.min(1, Math.max(0, cue.volume));
    if (!el.src.endsWith(track)) {
      el.src = track;
      el.currentTime = 0;
    }
    applyVolume();
    tryPlay();
    // cue 对象每次渲染重建，触发只看 key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey]);

  // 暂停/继续与退出：只在状态变化时动播放器，避免与换曲 effect 重复 play
  const wasPausedRef = React.useRef(pausedRef.current);
  React.useEffect(() => {
    const el = elRef.current;
    const wasPaused = wasPausedRef.current;
    const nowPaused = pausedRef.current;
    wasPausedRef.current = nowPaused;
    if (!el) return;
    if (nowPaused && !wasPaused) el.pause();
    else if (!nowPaused && wasPaused) tryPlay();
  }, [enabled, playing, ready, tryPlay]);

  React.useEffect(
    () => () => {
      const el = elRef.current;
      elRef.current = null;
      if (!el) return;
      el.pause();
      el.removeAttribute('src');
      el.load();
    },
    [],
  );
}
