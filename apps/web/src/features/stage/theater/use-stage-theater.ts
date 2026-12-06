import { useCallback, useEffect, useRef, useState } from 'react';
import type { StageDirection, StageSlot } from '@wbfm/shared/schemas';
import type { StageVoice } from '../voice/use-stage-voice';
import type { StageMotionCue } from './stage-motion-cue';
import type { TheaterEpisode, TheaterLine } from './theater-script';
import { theaterCastDirection, theaterDirections, theaterStepMs } from './theater-script';
import { stageMotionCue } from './stage-motion-adapter';
import { useTheaterAudio } from './use-theater-audio';
import { useTheaterPreload } from './use-theater-preload';
import { useTheaterReadiness } from './use-theater-readiness';

/** 空集/空句的兜底停留 */
export const THEATER_STEP_MS = 5200;
/** 语音卡住（自动播放拦截/解码异常）时最长等待，避免整场停在同一句 */
const MAX_SPEAK_HOLD_MS = 15000;

export interface StageTheaterState {
  index: number;
  total: number;
  playing: boolean;
  current: TheaterLine;
  /** 当前台词的舞台动作 cue（说话者执行） */
  cue: StageMotionCue;
  restart: () => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  bgmMuted: boolean;
  audioBlocked: boolean;
  toggleBgm: () => void;
  /** 三席 VRM 是否就绪（加载幕布据此关闭） */
  ready: boolean;
  readyCount: number;
  readyTotal: number;
  markActorReady: (slot: StageSlot) => void;
}

/**
 * 小剧场轮播：进入时换 cast，按句派发 StageDirection。
 * 每句停留由文本长度估算，语音播放期间继续等待，避免字幕与声音错位。
 */
export function useStageTheater(args: {
  enabled: boolean;
  episode: TheaterEpisode;
  applyDirection: (direction: StageDirection) => void;
  /** 传入后启用语音与 BGM；不传时只走纯字幕轮播 */
  voice?: StageVoice;
  /** 暂停/切后台/退出剧场时清口型；缺省仅不推进时间线 */
  clearSpeech?: () => void;
  /** 退出剧场时停止 TTS；必须在 enabled=false 的本帧执行，不能等下一句 */
  stopVoice?: () => void;
}): StageTheaterState {
  const { enabled, episode, applyDirection, voice, clearSpeech, stopVoice } = args;
  const total = episode.lines.length;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hidden, setHidden] = useState(false);
  const current = episode.lines[index] ?? episode.lines[0]!;
  const readiness = useTheaterReadiness(episode.cast, enabled);
  useTheaterPreload(episode.cast, enabled);
  const audio = useTheaterAudio({
    enabled,
    playing,
    ready: readiness.ready,
    episode,
    line: current,
    index,
    voice,
  });

  // 语音播放中不推进，避免长句被下一句截断
  const speakingRef = useRef(false);
  speakingRef.current = Boolean(voice?.speaking);
  const speakingSinceRef = useRef<number | null>(null);
  // 手动操作（重播/上下一句/暂停/切集）必须同时作废旧计时：
  // 1) restart 在首句时 index 不变，光靠 index 依赖不会重建倒计时，旧的 startedAt 会让下一 tick 立刻跳句；
  // 2) 250ms tick 若正好在点击前后排队，旧闭包会把 index 再 +1。
  const timerRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const [epoch, setEpoch] = useState(0);
  const stopTimeline = useCallback(() => {
    generationRef.current += 1;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 窗口隐藏时暂停时间线，回前台重新计时，避免切后台继续跑台词
  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    applyDirection(theaterCastDirection(episode));
    stopTimeline();
    setIndex(0);
    setPlaying(true);
  }, [enabled, episode, applyDirection, stopTimeline]);

  useEffect(() => {
    if (!enabled || !playing || !readiness.ready || hidden || total === 0) return;
    const generation = generationRef.current;
    const line = episode.lines[index];
    const step = line ? theaterStepMs(line) : THEATER_STEP_MS;
    const startedAt = performance.now();
    speakingSinceRef.current = null;
    const timer = window.setInterval(() => {
      // 手动操作已作废本轮计时：忽略已排队的旧 tick
      if (generation !== generationRef.current) return;
      const now = performance.now();
      if (speakingRef.current) {
        if (speakingSinceRef.current === null) speakingSinceRef.current = now;
        if (now - speakingSinceRef.current < MAX_SPEAK_HOLD_MS) return;
      } else {
        speakingSinceRef.current = null;
      }
      if (now - startedAt < step) return;
      window.clearInterval(timer);
      setIndex((current) => (current + 1) % total);
    }, 250);
    timerRef.current = timer;
    return () => {
      window.clearInterval(timer);
      if (timerRef.current === timer) timerRef.current = null;
    };
  }, [enabled, playing, readiness.ready, hidden, index, total, episode, epoch]);

  useEffect(() => {
    if (!enabled || !playing || hidden) return;
    for (const direction of theaterDirections(episode, index)) {
      applyDirection(direction);
    }
    // playing/hidden 参与：恢复演出时重放当前句，重建已被清理的发言状态。
  }, [enabled, episode, index, playing, hidden, applyDirection]);

  // 暂停/切后台/收场立即收口型；恢复时上面的 effect 重建当前句发言状态。
  // 禁用可能意味着刚切到剧本/run：只停声音，不替新模式清首句；
  // 口型清理由下一句单写者、cast 或各自终止事件负责。
  useEffect(() => {
    if (!enabled) {
      stopVoice?.();
      return;
    }
    if (playing && !hidden) return;
    clearSpeech?.();
  }, [enabled, playing, hidden, clearSpeech, stopVoice]);

  const restart = useCallback(() => {
    stopTimeline();
    setIndex(0);
    setPlaying(true);
    // 首句上重播时 index 不变，必须显式重置倒计时
    setEpoch((value) => value + 1);
  }, [stopTimeline]);
  const toggle = useCallback(() => {
    stopTimeline();
    setPlaying((value) => !value);
  }, [stopTimeline]);
  const next = useCallback(() => {
    stopTimeline();
    setIndex((current) => (total === 0 ? 0 : (current + 1) % total));
  }, [total, stopTimeline]);
  const prev = useCallback(() => {
    stopTimeline();
    setIndex((current) => (total === 0 ? 0 : (current - 1 + total) % total));
  }, [total, stopTimeline]);

  return {
    index,
    total,
    playing,
    current,
    cue: stageMotionCue(current),
    restart,
    toggle,
    next,
    prev,
    bgmMuted: audio.bgmMuted,
    audioBlocked: audio.audioBlocked,
    toggleBgm: audio.toggleBgm,
    ready: readiness.ready,
    readyCount: readiness.readyCount,
    readyTotal: readiness.total,
    markActorReady: readiness.markReady,
  };
}
