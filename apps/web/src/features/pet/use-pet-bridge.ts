'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { PetPerformanceEvent, PetVoiceState } from '@wbfm/shared/pet';
import { DEFAULT_MOTION_MOOD, type MotionMood } from '@wbfm/shared/schemas';
import { DEFAULT_EXPRESSION, type ExpressionTag } from '@/features/avatar';
import { getPetBridge } from './pet-bridge';
import { isPetHitPointAt } from './stage/hit-proxy';

export interface PetRuntime {
  /** 桌面桥是否可用（false 时页面会重定向，仅首帧可能为 false） */
  ready: boolean;
  voiceState: PetVoiceState;
  voiceResetRevision: number;
  subtitle: string;
  expression: ExpressionTag;
  /**
   * v2.2：主窗经 IPC 中继的展示关系等级（0 陌生 / 1 认识 / 2 搭档 / 3 挚友）。
   * 无快照（主窗未推）恒 0 —— 交互门控按「陌生」保守处理，不再读不存在的 settings 字段。
   */
  relationshipLevel: number;
  /** v2.2：主窗经 IPC 中继的情绪档位（驱动待机动作挑选）；无快照回落 normal */
  mood: MotionMood;
  /** Live2D 口型电平读取器（rAF 轮询，不走渲染） */
  getLevel: () => number;
}

/**
 * /pet 窗运行时：订阅主进程转发的表现事件 + 全局 mousemove 命中上报。
 *
 * 悬停用 window mousemove + 坐标命中盒（穿透 forward 态下 pointerenter 不可靠），
 * rAF 合并一帧最多上报一次；离开窗口边界视为离开命中区。
 */
export function usePetBridge(): PetRuntime {
  const router = useRouter();
  const bridge = React.useMemo(() => getPetBridge(), []);

  const [voiceState, setVoiceState] = React.useState<PetVoiceState>('idle');
  const [voiceResetRevision, setVoiceResetRevision] = React.useState(0);
  const [subtitle, setSubtitle] = React.useState('');
  const [expression, setExpression] = React.useState<ExpressionTag>(DEFAULT_EXPRESSION);
  const [relationshipLevel, setRelationshipLevel] = React.useState(0);
  const [mood, setMood] = React.useState<MotionMood>(DEFAULT_MOTION_MOOD);
  const levelRef = React.useRef(0);
  /** v2.23：字幕兜底计时——停止事件丢失时也不会让旧句子永久挂在头顶 */
  const subtitleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const SUBTITLE_TTL_MS = 8_000;

  const clearSubtitle = React.useCallback(() => {
    if (subtitleTimerRef.current) {
      clearTimeout(subtitleTimerRef.current);
      subtitleTimerRef.current = null;
    }
    setSubtitle('');
  }, []);

  React.useEffect(
    () => () => {
      if (subtitleTimerRef.current) clearTimeout(subtitleTimerRef.current);
    },
    [],
  );

  React.useEffect(() => {
    if (!bridge) {
      // 裸浏览器访问 /pet（无 preload 桥）：重定向回主对话页，不初始化形象
      router.replace('/chat');
      return;
    }
    const off = bridge.onPerformance((event: PetPerformanceEvent) => {
      switch (event.kind) {
        case 'level':
          levelRef.current = event.value;
          break;
        case 'state':
          setVoiceState(event.state);
          // 朗读结束立即清字幕：否则最后一句/碎片会一直留在气泡里
          if (event.state === 'idle') {
            levelRef.current = 0;
            clearSubtitle();
          }
          break;
        case 'subtitle':
          setSubtitle(event.text);
          if (subtitleTimerRef.current) clearTimeout(subtitleTimerRef.current);
          subtitleTimerRef.current = setTimeout(clearSubtitle, SUBTITLE_TTL_MS);
          break;
        case 'expression':
          setExpression(event.tag as ExpressionTag);
          break;
        case 'relationship':
          setRelationshipLevel(event.level);
          setMood(event.mood);
          break;
        case 'conversation':
          clearSubtitle();
          setExpression(DEFAULT_EXPRESSION);
          setVoiceState('idle');
          setVoiceResetRevision((revision) => revision + 1);
          levelRef.current = 0;
          break;
      }
    });
    return off;
  }, [bridge, router, clearSubtitle]);

  React.useEffect(() => {
    if (!bridge) return;
    let lastHover: boolean | null = null;
    let scheduled = false;
    const report = (hovering: boolean) => {
      if (hovering === lastHover) return;
      lastHover = hovering;
      bridge.reportHover(hovering);
    };
    const onMove = (event: MouseEvent) => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        report(
          isPetHitPointAt(event.clientX, event.clientY, window.innerWidth, window.innerHeight),
        );
      });
    };
    const onLeave = () => report(false);
    window.addEventListener('mousemove', onMove);
    document.documentElement.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('mousemove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
    };
  }, [bridge]);

  const getLevel = React.useCallback(() => levelRef.current, []);

  return {
    ready: Boolean(bridge),
    voiceState,
    voiceResetRevision,
    subtitle,
    expression,
    relationshipLevel,
    mood,
    getLevel,
  };
}
