/**
 * v6.0 M4：歌曲节拍计划（纯函数）。
 *
 * 只描述节拍网格，不持有音频状态；song 模板据此把口型与手势对齐到强拍，
 * 运行时由演出谱 audio/face 轨道消费。BPM 越界时夹到 40..200，保证纯函数可用。
 */

import { clampInt } from './common';
import { SHOW_TEMPLATE_DEFAULT_BPM } from './types';

export interface SongBeat {
  index: number;
  /** 相对歌曲起点的毫秒 */
  at: number;
  /** 是否为小节第一拍（强拍） */
  strong: boolean;
}

export interface SongBeatPlan {
  bpm: number;
  /** 单拍毫秒（可能含小数） */
  beatMs: number;
  /** 单小节毫秒 */
  barMs: number;
  beats: SongBeat[];
  /** 强拍在 beats 中的下标，便于按小节取点 */
  strongBeats: number[];
}

/** BPM + 时长 → 节拍网格；默认 4/4 */
export function songBeatPlan(
  bpm: number = SHOW_TEMPLATE_DEFAULT_BPM,
  durationMs: number,
  beatsPerBar = 4,
): SongBeatPlan {
  const safeBpm = clampInt(bpm, 40, 200);
  const safeBeatsPerBar = clampInt(beatsPerBar, 2, 8);
  const safeDuration = Math.max(1, durationMs);
  const beatMs = 60_000 / safeBpm;
  const barMs = beatMs * safeBeatsPerBar;
  const count = Math.max(1, Math.floor(safeDuration / beatMs));
  const beats: SongBeat[] = Array.from({ length: count }, (_, index) => ({
    index,
    at: Math.round(index * beatMs),
    strong: index % safeBeatsPerBar === 0,
  }));
  return {
    bpm: safeBpm,
    beatMs,
    barMs,
    beats,
    strongBeats: beats.filter((beat) => beat.strong).map((beat) => beat.index),
  };
}
