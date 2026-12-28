'use client';

import * as React from 'react';

/**
 * 试听音频播放器：统一管理 Audio 与 object URL 生命周期。
 * - 播放前停止上一段；
 * - 结束/错误/播放被拒/组件卸载时 pause + revoke；
 * - 卸载后异步返回的 URL 交给 play() 立即回收。
 */
export function useVoicePreviewPlayer() {
  const [playing, setPlaying] = React.useState(false);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const urlRef = React.useRef<string | null>(null);
  const aliveRef = React.useRef(true);

  const release = React.useCallback((notify = true) => {
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        /* 忽略：已结束或已释放的音频 */
      }
    }
    const url = urlRef.current;
    urlRef.current = null;
    if (url) URL.revokeObjectURL(url);
    if (notify) setPlaying(false);
  }, []);

  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      release(false);
    };
  }, [release]);

  const stop = React.useCallback(() => release(true), [release]);

  const play = React.useCallback(
    async (url: string, onPlaybackError?: () => void): Promise<void> => {
      if (!aliveRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      release(false);
      urlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        if (audioRef.current === audio) release(true);
      };
      audio.onerror = () => {
        if (audioRef.current !== audio) return;
        release(true);
        onPlaybackError?.();
      };
      setPlaying(true);
      try {
        await audio.play();
      } catch (error) {
        if (audioRef.current !== audio) return;
        release(true);
        throw error;
      }
    },
    [release],
  );

  const isAlive = React.useCallback(() => aliveRef.current, []);

  return { playing, play, stop, isAlive };
}
