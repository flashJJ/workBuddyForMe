/**
 * v7.22：主动对话（F8）契约与低频闸门纯函数（从 use-proactive-chat.ts 抽出）。
 */
import type { VoiceSettings } from '@wbfm/shared/schemas';
import type { VoiceAudioFrame } from '@/features/voice/runtime';

/** 主动气泡：skip-history 轮的临时内容，不进消息列表、不持久化 */
export interface ProactiveBubble {
  messageId: string;
  content: string;
  status: 'streaming' | 'completed' | 'error';
}

export interface UseProactiveChatArgs {
  assistantId: string;
  conversationId: string | null;
  voiceSettings: VoiceSettings | null | undefined;
  /** TTS 模型是否就绪（未就绪时静默降级为纯文字气泡） */
  ttsReady: boolean;
  /** 形象栏或桌宠任一可用（主动气泡的呈现出口） */
  hasVisualOutlet: boolean;
  /** 已配置可用对话模型 */
  hasChatModel: boolean;
  /** 正常对话轮次或聆听/思考中（主动轮绝不与之并发） */
  busy: boolean;
  /** 当前有语音在播（含主动轮自己的 TTS）：只重置空闲计时，不触发自我中断 */
  speaking?: boolean;
  /** 语音帧出口（入播放队列 + 桌宠中继），与正常对话同一路径 */
  onAudio: (frame: VoiceAudioFrame) => void;
  /** 中断主动轮时同步停掉未播完的 TTS */
  onCancelPlayback: () => void;
  /** v5.9：主窗隐藏或无视觉出口时改走系统通知（需 selfInitiativeEnabled） */
  notifyEnabled?: boolean;
  /** v5.6 安静模式：临时抑制主动搭话（含通知通道） */
  quiet?: boolean;
  /** 通知标题（她的名字；缺省「她」） */
  notifyTitle?: string;
  /** 系统通知出口（Electron 桥）；浏览器无桥时由调用方省略 */
  onNotify?: (payload: { title: string; body: string }) => void;
}

export interface UseProactiveChatResult {
  bubble: ProactiveBubble | null;
  /** 主动轮是否进行中（用于气泡 loading 样式/调试） */
  active: boolean;
  dismiss: () => void;
}

/** 空闲检查周期：10s；Electron 后台节流下也能在分钟级触发（阈值本身是百秒级） */
export const CHECK_INTERVAL_MS = 10_000;
/** 活动事件写时间戳的最小间隔（避免连续 mousemove 级事件刷屏，这里只听离散事件） */
export const ACTIVITY_THROTTLE_MS = 1_000;
/** 成功主动搭话后的最小间隔与每小时上限（只统计真正说出口的成功轮次） */
export const PROACTIVE_MIN_GAP_MS = 20 * 60 * 1000;
export const PROACTIVE_MAX_PER_HOUR = 2;
export const HOUR_MS = 60 * 60 * 1000;

/** 低频闸门：已成功搭话的时间戳 + 当前时刻 → 是否允许再开口（纯函数，便于单测） */
export function canProactiveSpeak(spokenAt: readonly number[], now: number): boolean {
  const recent = spokenAt.filter((at) => now - at < HOUR_MS);
  if (recent.length >= PROACTIVE_MAX_PER_HOUR) return false;
  const last = recent[recent.length - 1];
  return last === undefined || now - last >= PROACTIVE_MIN_GAP_MS;
}
