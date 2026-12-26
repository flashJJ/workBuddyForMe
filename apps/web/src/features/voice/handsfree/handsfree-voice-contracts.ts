import type { VoiceState } from '@wbfm/shared/schemas';
import type { VadMonitorError } from '../vad/use-vad-monitor';
import type { VadSensitivity } from '../vad/vad-detector';
import type { VoicePlayback } from '../use-voice-playback';
import type { VoiceStandbyMode, VoiceStandbyPhase } from '../standby/standby-gate';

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
  /** v7.39：待机隐私门策略（默认 off 保持现状；standby 空闲后待机不上传） */
  standbyMode?: VoiceStandbyMode;
  /** v7.39：进入待机的空闲阈值 ms（默认 30000） */
  standbyIdleMs?: number;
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
  /** v7.39：待机门相位（active/standby；默认 off 时恒为 active） */
  standbyPhase?: VoiceStandbyPhase;
  /** v7.39：手动唤醒（清空待机缓冲并恢复上传） */
  wakeFromStandby?: () => void;
}
