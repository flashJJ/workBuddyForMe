'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { SESSION_PRIORITY } from '@wbfm/shared/schemas';
import { useReunionGreeting, type ExpressionTag } from '@/features/avatar';
import type { PerformanceSessionRuntime } from '@/features/stage/session';

export const PET_REUNION_LINE_MS = 3600;
export const PET_REUNION_FLASH_MS = 1400;
const REUNION_OWNER = 'pet-reunion';

interface ReunionControllerLike {
  flashExpression?: (tag: ExpressionTag, durationMs: number, intensity?: 1 | 2 | 3) => void;
}

export interface PetReunionGreetingOptions {
  /** 情绪/短句/安静/勿扰/睡眠/语音/剧本门控由调用方计算后传入 */
  enabled: boolean;
  session: PerformanceSessionRuntime;
  controllerRef: React.RefObject<unknown>;
  showLine: (text: string, durationMs: number) => void;
  t: (key: MessageKey) => string;
  now?: () => number;
  random?: () => number;
  lineMs?: number;
  flashMs?: number;
}

/**
 * v7.71 U2-1：久别重逢接入桌宠统一会话（不抢骨骼）。
 * 判定复用 useReunionGreeting/localStorage 去重；表现通过 petSession 的
 * face/subtitle 资源 claim 提交，已有 script/directive 占用时整单拒绝并回滚，
 * 到期按 intentId 精确释放，旧定时器不能清掉同 owner 的新问候。
 * 返回 poke：桌宠窗自身写入 storage 不会触发本窗 storage 事件，指针重新进入
 * 桌宠时需由调用方直接调用它触发判定。
 */
export function usePetReunionGreeting(options: PetReunionGreetingOptions): () => void {
  const latest = React.useRef(options);
  latest.current = options;
  const activeIdsRef = React.useRef<Set<string>>(new Set());
  const timersRef = React.useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const serialRef = React.useRef(0);

  React.useEffect(
    () => () => {
      for (const handle of timersRef.current) clearTimeout(handle);
      timersRef.current.clear();
      for (const id of activeIdsRef.current) latest.current.session.releaseIntent(id);
      activeIdsRef.current.clear();
    },
    [],
  );

  return useReunionGreeting({
    enabled: options.enabled,
    now: options.now,
    random: options.random,
    onGreet: (greeting) => {
      const current = latest.current;
      const at = Math.round(current.now?.() ?? Date.now());
      const text = current.t(greeting.lineKey);
      serialRef.current += 1;
      const serial = `${at}:${greeting.tier}:${serialRef.current}`;
      const faceId = `${REUNION_OWNER}:${serial}:face`;
      const subtitleId = `${REUNION_OWNER}:${serial}:subtitle`;
      const face = current.session.submit(
        {
          id: faceId, owner: REUNION_OWNER, channel: 'face', key: 'face',
          priority: SESSION_PRIORITY.accent, at, payload: { tag: greeting.expression },
        },
        { runWriter: false },
      );
      if (!face.accepted) return;
      const subtitle = current.session.submit(
        {
          id: subtitleId, owner: REUNION_OWNER, channel: 'subtitle', key: 'subtitle',
          priority: SESSION_PRIORITY.accent, at, payload: { text },
        },
        { runWriter: false },
      );
      if (!subtitle.accepted) {
        current.session.releaseIntent(faceId);
        return;
      }
      activeIdsRef.current.add(faceId);
      activeIdsRef.current.add(subtitleId);
      const controller = current.controllerRef.current as ReunionControllerLike | null;
      controller?.flashExpression?.(greeting.expression, current.flashMs ?? PET_REUNION_FLASH_MS, 2);
      current.showLine(text, current.lineMs ?? PET_REUNION_LINE_MS);
      const timer = setTimeout(() => {
        timersRef.current.delete(timer);
        activeIdsRef.current.delete(faceId);
        activeIdsRef.current.delete(subtitleId);
        current.session.releaseIntent(faceId);
        current.session.releaseIntent(subtitleId);
      }, current.lineMs ?? PET_REUNION_LINE_MS);
      timersRef.current.add(timer);
    },
  });
}
