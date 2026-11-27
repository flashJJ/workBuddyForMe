'use client';

import * as React from 'react';
import type { SelfDesire } from '@wbfm/shared/types';
import type { ExpressionTag } from '@/features/avatar';

/** 与 ambient talk 共用同一个「上次互动」键，避免两套静默计时打架 */
const LAST_ACTIVE_KEY = 'wbfm.pet.lastActiveAt';
/** 检查节拍：自发小动作是分钟级事件 */
const CHECK_MS = 15_000;
/** 台词展示时长 */
const LINE_MS = 3600;
/** 表情闪动时长 */
const FLASH_MS = 900;

const EXPRESSION_BY_KIND: Record<SelfDesire['kind'], ExpressionTag> = {
  want: 'joy',
  curiosity: 'surprise',
  care: 'joy',
  plan: 'neutral',
};

interface SelfExpressionController {
  flashExpression?: (tag: ExpressionTag, durationMs: number, intensity?: 1 | 2 | 3) => void;
  playIdleMotion?: () => void;
}

export interface PetSelfExpressionOptions {
  /** 台词开关 && 非安静 && 非勿扰（睡眠/语音/剧本由 hook 内部判断） */
  enabled: boolean;
  sleeping: boolean;
  voiceState: string;
  controllerRef: React.RefObject<unknown>;
  isScriptPlaying?: () => boolean;
  speak: (text: string, durationMs: number) => void;
  /** 领取一次表达；缺省 POST /api/self/desires/next（测试可注入） */
  claim?: () => Promise<SelfDesire | null>;
  /** 测试注入：待机门槛与间隔 */
  idleThresholdMs?: number;
  minGapMs?: number;
  checkIntervalMs?: number;
  now?: () => number;
}

async function claimFromApi(): Promise<SelfDesire | null> {
  try {
    const response = await fetch('/api/self/desires/next', { method: 'POST' });
    if (!response.ok) return null;
    const data = (await response.json()) as { desire?: SelfDesire | null };
    return data.desire ?? null;
  } catch {
    return null;
  }
}

function readLastActive(now: number): number {
  try {
    const raw = Number(window.localStorage.getItem(LAST_ACTIVE_KEY));
    return Number.isFinite(raw) && raw > 0 && raw <= now ? raw : now;
  } catch {
    return now;
  }
}

/**
 * v5.8 自发小动作：待机 ≥10 分钟后，按她的心愿做一个动作 + 一句台词。
 *
 * - 服务端统一限流（20 分钟/次、每日 6 次、强度 ≥0.6），前端只负责挑选时机；
 * - 睡眠 / 说话 / 剧本播放 / 安静 / 勿扰时不发；
 * - 指针活动顺延静默计时；领取失败或为空时至少再等一个间隔，避免每 15 秒重试。
 */
export function usePetSelfExpression(options: PetSelfExpressionOptions): void {
  const argsRef = React.useRef(options);
  argsRef.current = options;

  React.useEffect(() => {
    const now = () => argsRef.current.now?.() ?? Date.now();
    const idleThreshold = argsRef.current.idleThresholdMs ?? 10 * 60 * 1000;
    const minGap = argsRef.current.minGapMs ?? 20 * 60 * 1000;
    const interval = argsRef.current.checkIntervalMs ?? CHECK_MS;
    const lastActiveRef = { current: readLastActive(now()) };
    let nextAt = 0;
    let pending = false;

    const touch = () => {
      lastActiveRef.current = now();
    };
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('pointermove', touch, { passive: true });

    const timer = window.setInterval(() => {
      const current = argsRef.current;
      if (!current.enabled || current.sleeping || current.voiceState !== 'idle') return;
      if (current.isScriptPlaying?.() === true) return;
      const at = now();
      if (at - lastActiveRef.current < idleThreshold) return;
      if (at < nextAt || pending) return;

      pending = true;
      const claim = current.claim ?? claimFromApi;
      void claim()
        .then((desire) => {
          nextAt = now() + minGap;
          if (!desire) return;
          current.speak(desire.content, LINE_MS);
          const controller = current.controllerRef.current as SelfExpressionController | null;
          controller?.flashExpression?.(EXPRESSION_BY_KIND[desire.kind], FLASH_MS, 1);
          controller?.playIdleMotion?.();
        })
        .catch(() => {
          nextAt = now() + minGap;
        })
        .finally(() => {
          pending = false;
        });
    }, interval);

    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('pointermove', touch);
      window.clearInterval(timer);
    };
  }, []);
}
