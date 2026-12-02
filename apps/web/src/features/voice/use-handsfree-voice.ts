'use client';

import * as React from 'react';
import type { VoiceAsrResponse, VoiceState } from '@wbfm/shared/schemas';
import { API } from '@/lib/api/endpoints';
import { apiUpload } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVadMonitor, type VadMonitorError } from './vad/use-vad-monitor';
import { AsrTurnTracker } from './vad/asr-turn-tracker';
import type { VadEvent, VadSensitivity } from './vad/vad-detector';
import type { VoicePlayback } from './use-voice-playback';
import { encodeWav16k } from './pcm-wav';

export interface HandsfreeVoiceOptions {
  /** ASR 模型已就绪（未就绪时禁止武装） */
  asrReady: boolean;
  /** inputMode='vad' 且 asrEnabled 时为 true */
  canArm: boolean;
  sensitivity: VadSensitivity;
  silenceMs: number;
  playback: VoicePlayback;
  /** 识别文本自动发送（进入会话） */
  onRecognizedSend: (text: string) => void;
  /** barge-in：中断当前流式回复（abort SSE） */
  onAbortTurn: () => void;
  /** v6.5：武装前授权（语音出口租约）；返回 false 则不武装 */
  beforeArm?: () => Promise<boolean>;
  /** v6.5：关闭武装后的清理（释放出口租约等） */
  onDisarm?: () => void;
}

export interface HandsfreeVoice {
  /** 用户是否显式开启免手（实际采集还要满足 canArm/asrReady） */
  armed: boolean;
  toggle: () => void;
  /** 显式武装（v2.4 M3：「一键开启语音对话」等外部入口直接武装，无需模拟点击） */
  arm: () => void;
  /** 显式解除武装（关闭即彻底停止采集与在途识别） */
  disarm: () => void;
  /** 合并后的四态：播放态以队列为准，其余取本地监听/思考 */
  voiceState: VoiceState;
  /** 麦克风采集实时电平（0~1，armed 时约 10Hz 刷新；未武装恒 0） */
  micLevel: number;
  /** 采集管线阶段：off/starting/on（on 才表示 worklet 已真正启动） */
  monitorPhase: 'off' | 'starting' | 'on';
  monitorError: VadMonitorError | null;
  asrError: string | null;
}

type LocalState = 'idle' | 'listening' | 'thinking';

/**
 * M4 免手语音编排：VAD 段 → ASR（单飞+单槽排队+超时/stale 隔离）→ 自动发送；
 * speech-start 撞播放态即 barge-in（停播放 + abort 生成）。
 */
export function useHandsfreeVoice(options: HandsfreeVoiceOptions): HandsfreeVoice {
  const { asrReady, canArm, sensitivity, silenceMs, playback, onRecognizedSend, onAbortTurn } =
    options;
  const { t } = useI18n();

  const [armed, setArmedState] = React.useState(false);
  // armed 的权威副本：setArmed/toggle 都经它判重，避免把副作用写进 setState 更新函数
  const armedRef = React.useRef(false);
  const [local, setLocal] = React.useState<LocalState>('idle');
  const [asrError, setAsrError] = React.useState<string | null>(null);
  // 实时麦克风电平（0~1，约 10Hz 刷新，仅供免手监听调试/电平指示）
  const [micLevel, setMicLevel] = React.useState(0);
  const lastLevelFlushRef = React.useRef(0);

  const busyRef = React.useRef(false);
  const queuedRef = React.useRef<Float32Array | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const trackerRef = React.useRef<AsrTurnTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new AsrTurnTracker();
  /** v6.5：claim 期间防止重复武装；卸载后不再写状态 */
  const armPendingRef = React.useRef(false);
  const aliveRef = React.useRef(true);
  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 最新回调/门控走 ref，段处理器只随监控生命周期建一次
  const cbRef = React.useRef({
    onRecognizedSend,
    onAbortTurn,
    playback,
    beforeArm: options.beforeArm,
    onDisarm: options.onDisarm,
  });
  cbRef.current = {
    onRecognizedSend,
    onAbortTurn,
    playback,
    beforeArm: options.beforeArm,
    onDisarm: options.onDisarm,
  };

  const monitorEnabled = armed && canArm && asrReady;

  /** 关闭武装的清理：作废轮次与在途识别（关闭即彻底停采集） */
  const teardown = React.useCallback(() => {
    trackerRef.current?.cancel();
    abortRef.current?.abort();
    abortRef.current = null;
    queuedRef.current = null;
    setLocal('idle');
  }, []);

  /** 显式设置武装态（外部入口一键武装与按钮 toggle 共用同一条路径） */
  const setArmed = React.useCallback(
    (next: boolean) => {
      if (armedRef.current === next) return;
      armedRef.current = next;
      setArmedState(next);
      if (!next) {
        teardown();
        cbRef.current.onDisarm?.();
      }
    },
    [teardown],
  );

  /**
   * v6.5：武装入口。先过 beforeArm（语音出口租约），授予后再进入监听；
   * 没有 beforeArm 时保持同步武装，兼容原有调用方与单测。
   */
  const requestArm = React.useCallback(() => {
    if (armedRef.current || armPendingRef.current) return;
    const gate = cbRef.current.beforeArm;
    if (!gate) {
      setArmed(true);
      return;
    }
    armPendingRef.current = true;
    void gate()
      .then((allowed) => {
        armPendingRef.current = false;
        if (allowed && aliveRef.current) setArmed(true);
      })
      .catch((error: unknown) => {
        armPendingRef.current = false;
        console.warn('[wbfm] 武装前授权失败，保持未武装:', error);
      });
  }, [setArmed]);

  const recognize = React.useCallback(async (samples: Float32Array) => {
    if (busyRef.current) {
      // 单飞：识别中又结束一段，只保留最新一段
      queuedRef.current = samples;
      return;
    }
    busyRef.current = true;
    setAsrError(null);
    setLocal('thinking');

    const tracker = trackerRef.current!;
    const turnId = tracker.start(() => {
      // 20s 超时：放弃本段，回到聆听，绝不卡在 thinking
      busyRef.current = false;
      queuedRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      setLocal('listening');
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const wav = encodeWav16k(samples);
      const form = new FormData();
      form.append('file', new File([wav], 'speech.wav', { type: 'audio/wav' }));
      const result = await apiUpload<VoiceAsrResponse>(API.voiceAsr, form, {
        signal: controller.signal,
      });
      if (!tracker.finish(turnId)) return; // stale：迟到响应丢弃

      const text = result.text.trim();
      if (text) {
        setLocal('idle'); // 有 TTS 时 speaking 由播放队列驱动
        cbRef.current.onRecognizedSend(text);
      } else {
        setLocal('listening');
      }
    } catch (err) {
      if (tracker.finish(turnId)) {
        setLocal('listening');
        if (!controller.signal.aborted) {
          setAsrError(err instanceof Error ? err.message : t('voice.handsfree.asrUnknown'));
        }
      }
    } finally {
      if (tracker.isCurrent(turnId)) abortRef.current = null;
      busyRef.current = false;
      const queued = queuedRef.current;
      if (queued) {
        queuedRef.current = null;
        void recognize(queued);
      }
    }
  }, [t]);

  const handleVadEvent = React.useCallback(
    (event: VadEvent) => {
      if (event === 'speech-start') {
        // 助手正在播报/收尾：确认用户开口的同一帧执行 barge-in
        if (cbRef.current.playback.getGate().speaking) {
          cbRef.current.playback.cancel();
          cbRef.current.onAbortTurn();
        }
        setLocal('listening');
      }
    },
    [],
  );

  const monitor = useVadMonitor({
    enabled: monitorEnabled,
    sensitivity,
    silenceMs,
    getGate: () => cbRef.current.playback.getGate(),
    onSegment: (samples) => void recognize(samples),
    onVadEvent: handleVadEvent,
    // 约 100ms 刷新一次电平，避免 32ms 每帧重渲染
    onLevel: (rms) => {
      const now = performance.now();
      if (now - lastLevelFlushRef.current >= 100) {
        lastLevelFlushRef.current = now;
        setMicLevel(rms);
      }
    },
  });

  // 关闭武装/失去条件：作废轮次与在途识别，复位本地态
  React.useEffect(() => {
    if (monitorEnabled) return;
    teardown();
    setMicLevel(0);
    // 失去武装条件（设置里关掉 ASR / 切回 PTT）时同步取消武装，避免残留 armed 假态
    if (!canArm || !asrReady) setArmed(false);
  }, [monitorEnabled, canArm, asrReady, teardown, setArmed]);

  const toggle = React.useCallback(() => {
    if (armedRef.current) setArmed(false);
    else requestArm();
  }, [requestArm, setArmed]);
  const arm = React.useCallback(() => requestArm(), [requestArm]);
  const disarm = React.useCallback(() => setArmed(false), [setArmed]);

  const voiceState: VoiceState = playback.speaking ? 'speaking' : local;

  return {
    armed,
    toggle,
    arm,
    disarm,
    voiceState,
    /** 麦克风采集实时电平（0~1，armed 时约 10Hz 刷新；未武装恒 0） */
    micLevel,
    /** 采集管线阶段：off/starting/on（on 才表示 worklet 已真正启动） */
    monitorPhase: monitor.phase,
    monitorError: monitor.error,
    asrError,
  };
}
