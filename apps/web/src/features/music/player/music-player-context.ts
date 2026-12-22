/** 音乐播放器类型、Context 与消费 Hook（从 music-player.tsx 外提，守 260 行预警） */
import * as React from 'react';
import type { MusicLoopMode, MusicTrack } from '../music-tracks';

/** 播放错误：空曲库 / 待生成 / 内置文件缺失 / 自动播放拦截 / 解码失败 */
export type MusicError = 'empty' | 'pending' | 'missing' | 'blocked' | 'decode';

export interface MusicPlayerState {
  tracks: MusicTrack[];
  current: MusicTrack | null;
  playing: boolean;
  volume: number;
  loop: MusicLoopMode;
  time: number;
  duration: number;
  error: MusicError | null;
  importing: boolean;
  /** v4.2：全局静音来自 AudioDirector，剧场按钮共享同一状态 */
  muted: boolean;
  toggleMuted: () => void;
  playTrack: (id: string) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  cycleLoop: () => void;
  refreshLibrary: () => Promise<void>;
  importFiles: (files: File[]) => Promise<{ saved: number; skipped: string[] }>;
  removeTrack: (id: string) => Promise<void>;
  dismissError: () => void;
}

export const MusicPlayerContext = React.createContext<MusicPlayerState | null>(null);

export function useMusicPlayer(): MusicPlayerState {
  const context = React.useContext(MusicPlayerContext);
  if (!context) throw new Error('useMusicPlayer must be used inside MusicProvider');
  return context;
}
