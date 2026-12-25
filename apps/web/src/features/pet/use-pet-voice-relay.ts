'use client';

import * as React from 'react';
import {
  PET_SUBTITLE_MAX,
  isStageDirectionFragment,
  stripStageDirections,
  type PetVoiceState,
} from '@wbfm/shared/pet';
import { DEFAULT_MOTION_MOOD, stripExpressionDirectives, type MotionMood } from '@wbfm/shared/schemas';
import { type Message } from '@wbfm/shared/types';
import { type SsePayloadMap } from '@wbfm/shared/api';
import { DEFAULT_EXPRESSION, latestExpression, type ExpressionTag } from '@/features/avatar';
import { getPetBridge } from './pet-bridge';

/** 桌宠电平中继节流：约 30Hz（口型动画本身不需要更高频率） */
const LEVEL_THROTTLE_MS = 33;

/** 取表情：F8 主动轮进行时以主动气泡内容为准，否则取最后一条助手消息 */
function useLastAssistantExpression(messages: Message[], proactiveContent?: string | null): ExpressionTag {
  return React.useMemo(() => {
    if (proactiveContent) {
      const proactiveTag = latestExpression(proactiveContent);
      if (proactiveTag) return proactiveTag;
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m?.role === 'assistant') return latestExpression(m.content) ?? DEFAULT_EXPRESSION;
    }
    return DEFAULT_EXPRESSION;
  }, [messages, proactiveContent]);
}

interface UsePetVoiceRelayArgs {
  /** 桌宠是否打开（主窗 onOpenChange 驱动） */
  active: boolean;
  voiceState: PetVoiceState;
  messages: Message[];
  conversationId: string | null;
  subscribeLevel: (sink: (level: number) => void) => () => void;
  /** F8：主动轮气泡文本（存在时表情优先跟随它） */
  proactiveContent?: string | null;
  /** v2.2：展示关系等级 0–3（交互门控真源；缺省 0 = 陌生） */
  relationshipLevel?: number;
  /** v2.2：情绪档位（待机动作挑选；缺省 normal） */
  mood?: MotionMood;
}

/** 句末标点：TTS 按逗号切块时，气泡要等整句结束再换行 */
const SENTENCE_END_RE = /[。！？!?；;.…]$/;

/** 合并同一句的相邻碎片；英文/数字直接相连时补一个空格 */
function mergeSentence(previous: string, next: string): string {
  if (!previous) return next;
  const needsSpace = /[A-Za-z0-9]$/.test(previous) && /^[A-Za-z0-9]/.test(next);
  return needsSpace ? `${previous} ${next}` : `${previous}${next}`;
}

/** 气泡展示：超长句保留最新一段并加省略号，避免只看到句首旧内容 */
function subtitleOf(sentence: string): string {
  if (sentence.length <= PET_SUBTITLE_MAX) return sentence;
  return `…${sentence.slice(-PET_SUBTITLE_MAX + 1)}`;
}

/**
 * 主窗 → 桌宠的语音表现中继（仅桌宠打开时活动）：
 * 电平（音频线程回调节流 30Hz）/ 状态 / 表情 / 切会话清空 / 朗读句字幕。
 * 主进程会再次净化载荷，这里保持源数据规范即可。
 */
export function usePetVoiceRelay({
  active,
  voiceState,
  messages,
  conversationId,
  subscribeLevel,
  proactiveContent = null,
  relationshipLevel = 0,
  mood = DEFAULT_MOTION_MOOD,
}: UsePetVoiceRelayArgs): (frame: SsePayloadMap['voice_audio']) => void {
  const bridge = React.useMemo(() => getPetBridge(), []);
  const activeNow = Boolean(bridge && active);
  const expression = useLastAssistantExpression(messages, proactiveContent);
  /** 同一句的碎片缓冲：TTS 会在逗号处切块，气泡不能每块都单独替换 */
  const sentenceRef = React.useRef('');
  const resetSentence = React.useCallback(() => {
    sentenceRef.current = '';
  }, []);

  // 电平：订阅音频渲染线程（隐藏窗口不暂停），按 33ms 节流转发
  React.useEffect(() => {
    if (!activeNow || !bridge) return;
    let lastEmit = 0;
    return subscribeLevel((level) => {
      const now = performance.now();
      if (now - lastEmit >= LEVEL_THROTTLE_MS) {
        lastEmit = now;
        bridge.relayPerformance({ kind: 'level', value: level });
      }
    });
  }, [activeNow, bridge, subscribeLevel]);

  React.useEffect(() => {
    if (activeNow && bridge) bridge.relayPerformance({ kind: 'state', state: voiceState });
  }, [activeNow, bridge, voiceState]);

  React.useEffect(() => {
    if (activeNow && bridge) bridge.relayPerformance({ kind: 'expression', tag: expression });
  }, [activeNow, bridge, expression]);

  // v2.2：关系等级 + 情绪档位快照（桌宠交互门控与待机动作挑选的真源）
  React.useEffect(() => {
    if (activeNow && bridge) {
      bridge.relayPerformance({ kind: 'relationship', level: relationshipLevel, mood });
    }
  }, [activeNow, bridge, relationshipLevel, mood]);

  // 激活或切换会话：通知桌宠清空字幕/表情，避免上一轮残留
  React.useEffect(() => {
    if (activeNow && bridge) bridge.relayPerformance({ kind: 'conversation' });
  }, [activeNow, bridge, conversationId]);

  // 停止朗读 / 切换句子来源时丢弃未成句的缓冲（下一轮从新句子开始）
  React.useEffect(() => {
    if (voiceState !== 'speaking') resetSentence();
  }, [voiceState, resetSentence]);
  React.useEffect(() => {
    resetSentence();
  }, [conversationId, resetSentence]);

  return React.useCallback(
    (frame: SsePayloadMap['voice_audio']) => {
      if (!activeNow || !bridge) return;
      const raw = stripExpressionDirectives(frame.fragment).trim();
      // v6.3 M4：舞台说明/选项/分隔线不进气泡；句中【…】也要剥掉
      if (!raw || isStageDirectionFragment(raw)) return;
      const text = stripStageDirections(raw);
      // v2.23：TTS 按句切分时会推来只有标点/符号的碎片（如「，」「。」），
      // 桌宠侧会渲染成一个几乎空白的气泡；没有文字或数字的碎片直接丢弃。
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
      // 流式切句会在逗号处提前出声：同一句的多个碎片先拼接再下发，
      // 气泡才不会只剩「之后每次出场，」这类半句。
      const sentence = mergeSentence(sentenceRef.current, text);
      sentenceRef.current = SENTENCE_END_RE.test(text) ? '' : sentence;
      bridge.relayPerformance({
        kind: 'subtitle',
        text: subtitleOf(sentence),
      });
    },
    [activeNow, bridge],
  );
}

/**
 * 订阅桌宠开关状态（主窗设置页/对话页用）。
 * 挂载时拉取当前值，之后跟随主进程广播；纯浏览器（无桥）恒为 false。
 */
export function usePetOpenState(): boolean {
  const bridge = React.useMemo(() => getPetBridge(), []);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    if (!bridge) {
      setOpen(false);
      return;
    }
    let alive = true;
    void bridge
      .isOpen()
      .then((value) => {
        if (alive) setOpen(value);
      })
      .catch(() => { /* 忽略：桌宠开合状态查询失败按未打开处理 */ });
    const off = bridge.onOpenChange((change) => {
      if (alive) setOpen(change.open);
    });
    return () => {
      alive = false;
      off();
    };
  }, [bridge]);

  return Boolean(bridge && open);
}
