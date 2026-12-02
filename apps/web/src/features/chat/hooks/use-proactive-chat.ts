'use client';

import * as React from 'react';
import type { SsePayloadMap } from '@wbfm/shared/api';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import { API } from '@/lib/api/endpoints';
import { withManagedHeaders } from '@/lib/api/client';
import { SseReader } from '@/lib/api/sse-reader';
import type { VoiceAudioFrame } from '@/features/voice/runtime';

/** 主动气泡：skip-history 轮的临时内容，不进消息列表、不持久化 */
export interface ProactiveBubble {
  messageId: string;
  content: string;
  status: 'streaming' | 'completed' | 'error';
}

interface UseProactiveChatArgs {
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

interface UseProactiveChatResult {
  bubble: ProactiveBubble | null;
  /** 主动轮是否进行中（用于气泡 loading 样式/调试） */
  active: boolean;
  dismiss: () => void;
}

/** 空闲检查周期：10s；Electron 后台节流下也能在分钟级触发（阈值本身是百秒级） */
const CHECK_INTERVAL_MS = 10_000;
/** 活动事件写时间戳的最小间隔（避免连续 mousemove 级事件刷屏，这里只听离散事件） */
const ACTIVITY_THROTTLE_MS = 1_000;
/** 成功主动搭话后的最小间隔与每小时上限（只统计真正说出口的成功轮次） */
export const PROACTIVE_MIN_GAP_MS = 20 * 60 * 1000;
export const PROACTIVE_MAX_PER_HOUR = 2;
const HOUR_MS = 60 * 60 * 1000;

/** 低频闸门：已成功搭话的时间戳 + 当前时刻 → 是否允许再开口（纯函数，便于单测） */
export function canProactiveSpeak(spokenAt: readonly number[], now: number): boolean {
  const recent = spokenAt.filter((at) => now - at < HOUR_MS);
  if (recent.length >= PROACTIVE_MAX_PER_HOUR) return false;
  const last = recent[recent.length - 1];
  return last === undefined || now - last >= PROACTIVE_MIN_GAP_MS;
}

/**
 * F8 主动说话：仅 proactiveEnabled 且有视觉出口时武装；用户离散操作与正常轮次重置计时；
 * 到阈值且全局空闲时发起一次 skip-history 轻量轮（单飞）；成功搭话后 20 分钟冷却、
 * 每小时最多 2 次；用户开始新对话立即中止主动轮。
 */
export function useProactiveChat(args: UseProactiveChatArgs): UseProactiveChatResult {
  const { assistantId, conversationId, voiceSettings, hasVisualOutlet, hasChatModel } = args;
  const [bubble, setBubble] = React.useState<ProactiveBubble | null>(null);
  const [active, setActive] = React.useState(false);

  const lastActivityRef = React.useRef(Date.now());
  const inFlightRef = React.useRef(false);
  const controllerRef = React.useRef<AbortController | null>(null);
  /** 成功搭话时间戳（L3 低频闸门：失败重试不计入，避免影响瞬断恢复） */
  const spokenAtRef = React.useRef<number[]>([]);
  // 最新参数供 interval/事件闭包读取，避免重建监听器
  const argsRef = React.useRef(args);
  argsRef.current = args;

  const abortActive = React.useCallback(
    (silent: boolean) => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
      setActive(false);
      argsRef.current.onCancelPlayback();
      if (silent) setBubble(null);
      else setBubble((prev) => (prev && prev.status === 'streaming' ? null : prev));
    },
    [],
  );

  const dismiss = React.useCallback(() => {
    abortActive(true);
    lastActivityRef.current = Date.now();
  }, [abortActive]);

  // 武装条件（与计时器一致）：仅此时挂全局活动监听，日常浏览零开销
  const armed =
    Boolean(voiceSettings?.proactiveEnabled) &&
    Boolean(assistantId) &&
    hasChatModel &&
    !args.quiet &&
    (hasVisualOutlet || Boolean(args.notifyEnabled));

  // 全局离散活动：重置计时；活动期间收起已完成的主动气泡
  React.useEffect(() => {
    if (!armed) return;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current < ACTIVITY_THROTTLE_MS) return;
      lastActivityRef.current = now;
      setBubble((prev) => (prev && prev.status !== 'streaming' ? null : prev));
    };
    window.addEventListener('pointerdown', onActivity, true);
    window.addEventListener('keydown', onActivity, true);
    window.addEventListener('wheel', onActivity, true);
    return () => {
      window.removeEventListener('pointerdown', onActivity, true);
      window.removeEventListener('keydown', onActivity, true);
      window.removeEventListener('wheel', onActivity, true);
    };
  }, [armed]);

  // 正常轮次开始/聆听思考：立即中止主动轮；轮次起止都刷新空闲计时。
  // speaking 单独处理：主动轮自己的 TTS 也会进入 speaking，不能因此 abort 自己。
  React.useEffect(() => {
    lastActivityRef.current = Date.now();
    if (args.busy) abortActive(true);
  }, [args.busy, abortActive]);

  React.useEffect(() => {
    // speaking 的进入与结束都重新计空闲：说完后至少再等一个完整阈值
    lastActivityRef.current = Date.now();
  }, [args.speaking]);

  // v6.5 M3：安静/窗口静音/失焦降级生效时中止在途主动轮（恢复后不补播）
  React.useEffect(() => { if (args.quiet) abortActive(true); }, [args.quiet, abortActive]);

  // 卸载清理
  React.useEffect(() => () => controllerRef.current?.abort(), []);

  const trigger = React.useCallback(async () => {
    const a = argsRef.current;
    if (
      inFlightRef.current ||
      a.busy ||
      a.speaking ||
      a.quiet ||
      !a.hasChatModel ||
      (!a.hasVisualOutlet && !a.notifyEnabled) ||
      !a.voiceSettings?.proactiveEnabled
    ) {
      return;
    }
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const useNotification = Boolean(a.notifyEnabled) && (hidden || !a.hasVisualOutlet);
    inFlightRef.current = true;
    setActive(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    // holder 对象：属性访问不参与 TS 控制流窄化（let 在嵌套回调里被赋值会被误窄化为 null）
    const holder: { bubble: ProactiveBubble | null } = { bubble: null };

    const finish = (status: ProactiveBubble['status']) => {
      inFlightRef.current = false;
      setActive(false);
      controllerRef.current = null;
      if (status === 'completed' && holder.bubble) {
        // 只有「真的说出口」才计入低频闸门
        const now = Date.now();
        spokenAtRef.current = spokenAtRef.current.filter((at) => now - at < HOUR_MS);
        spokenAtRef.current.push(now);
        if (useNotification) {
          // v5.9：隐藏态只发一条系统通知，不保留气泡（恢复窗口不重复展示）
          a.onNotify?.({
            title: a.notifyTitle || '她',
            body: holder.bubble.content.trim().slice(0, 200),
          });
          setBubble(null);
          return;
        }
      }
      if (status === 'error') {
        // 主动搭话失败不打扰用户：静默收起
        setBubble(null);
      } else if (holder.bubble) {
        holder.bubble = { ...holder.bubble, status };
        setBubble(holder.bubble);
      }
    };

    try {
      const useTts = Boolean(a.voiceSettings.ttsEnabled && a.ttsReady);
      const response = await fetch(
        API.chatProactive,
        withManagedHeaders({
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            assistantId: a.assistantId,
            ...(a.conversationId ? { conversationId: a.conversationId } : {}),
            ...(useTts ? { voice: { tts: true } } : {}),
            selfContext: { channel: useNotification ? 'notification' : 'bubble' },
          }),
          signal: controller.signal,
        }),
      );
      if (!response.ok || !response.body) {
        finish('error');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const event of parser.feed(decoder.decode(value, { stream: true }))) {
          switch (event.event) {
            case 'meta': {
              const data = event.data as SsePayloadMap['meta'];
              holder.bubble = { messageId: data.messageId, content: '', status: 'streaming' };
              setBubble(holder.bubble);
              break;
            }
            case 'delta': {
              const data = event.data as SsePayloadMap['delta'];
              if (holder.bubble) {
                holder.bubble = {
                  ...holder.bubble,
                  content: holder.bubble.content + data.content,
                };
                setBubble(holder.bubble);
              }
              break;
            }
            case 'voice_audio':
              a.onAudio(event.data as VoiceAudioFrame);
              break;
            case 'done':
              finish('completed');
              break;
            case 'error':
              finish('error');
              break;
            default:
              break;
          }
        }
      }
      if (inFlightRef.current) finish('completed');
    } catch {
      // 主动 abort 或网络问题均静默（abort 由调用方负责 UI 清理）
      if (controller.signal.aborted) {
        inFlightRef.current = false;
        setActive(false);
      } else {
        finish('error');
      }
    }
  }, []);

  // 空闲计时器
  React.useEffect(() => {
    if (!armed) return;
    lastActivityRef.current = Date.now();
    const timer = window.setInterval(() => {
      if (argsRef.current.busy || argsRef.current.speaking || inFlightRef.current) return;
      const idleMs = (voiceSettings?.proactiveIdleSeconds ?? 300) * 1000;
      if (Date.now() - lastActivityRef.current < idleMs) return;
      // L3 低频闸门：成功说过话的轮次才计数（每小时上限 + 最小间隔）
      const now = Date.now();
      if (!canProactiveSpeak(spokenAtRef.current, now)) return;
      lastActivityRef.current = now;
      void trigger();
    }, CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [armed, voiceSettings?.proactiveIdleSeconds, trigger]);

  // 助手/会话切换：收起旧气泡并重新计时
  React.useEffect(() => {
    abortActive(true);
    lastActivityRef.current = Date.now();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantId, conversationId]);

  return { bubble, active, dismiss };
}
