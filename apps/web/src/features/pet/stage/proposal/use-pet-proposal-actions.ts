'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { apiGet } from '@/lib/api/client';
import type { ProposalCandidate } from './proposal-logic';

export interface UsePetProposalActionsOptions {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  showLine: (text: string, durationMs: number) => void;
  playScene: (sceneId: string) => boolean;
  improvise: () => Promise<void> | void;
  requestRoamingNow?: () => Promise<boolean>;
  openTheater?: () => void;
  inviteChat: () => void;
  /** 当前展示角色的 selfKey（= modelId），用于按角色读取回忆/心愿 */
  selfKey?: string;
  flashExpression?: (tag: 'joy', durationMs: number) => void;
}

interface SelfMemoryListResponse {
  memories?: Array<{ content?: string }>;
}

interface SelfDesireListResponse {
  desires?: Array<{ content?: string }>;
}

/** v7.12：征询通过后的动作执行器；API 失败一律回落本地台词，不阻塞桌宠 */
export function usePetProposalActions(
  options: UsePetProposalActionsOptions,
): (candidate: ProposalCandidate) => Promise<void> {
  const latest = React.useRef(options);
  latest.current = options;
  return React.useCallback(async (candidate: ProposalCandidate): Promise<void> => {
    const current = latest.current;
    switch (candidate.id) {
      case 'scene-play': {
        const sceneId = candidate.payload?.sceneId;
        if (!sceneId || !current.playScene(sceneId)) {
          current.showLine(current.t('pet.proposal.sceneFallback'), 2800);
        }
        return;
      }
      case 'scene-improvise':
        await current.improvise();
        return;
      case 'roam-walk': {
        let started = false;
        try {
          started = (await current.requestRoamingNow?.()) === true;
        } catch {
          started = false;
        }
        current.showLine(
          current.t(started ? 'pet.proposal.roamAck' : 'pet.proposal.roamUnavailable'),
          started ? 2400 : 2800,
        );
        return;
      }
      case 'theater-open':
        if (current.openTheater) current.openTheater();
        else current.showLine(current.t('pet.proposal.theaterUnavailable'), 2800);
        return;
      case 'chat-invite':
        current.inviteChat();
        return;
      case 'memory-share': {
        try {
          const selfQuery = current.selfKey ? `&selfKey=${encodeURIComponent(current.selfKey)}` : '';
          const response = await apiGet<SelfMemoryListResponse>(
            `/api/self/memories?status=active&limit=1&sort=recent${selfQuery}`,
          );
          const content = response.memories?.[0]?.content?.trim();
          if (content) {
            current.showLine(current.t('pet.proposal.memoryLine', { content }), 5200);
            current.flashExpression?.('joy', 1200);
            return;
          }
        } catch {
          // 读取失败按没有可讲内容处理
        }
        current.showLine(current.t('pet.proposal.memoryFallback'), 3200);
        return;
      }
      case 'desire-share': {
        try {
          const selfQuery = current.selfKey ? `&selfKey=${encodeURIComponent(current.selfKey)}` : '';
          const response = await apiGet<SelfDesireListResponse>(`/api/self/desires?status=open${selfQuery}`);
          const content = response.desires?.[0]?.content?.trim();
          if (content) {
            current.showLine(current.t('pet.proposal.desireLine', { content }), 4600);
            current.flashExpression?.('joy', 1200);
            return;
          }
        } catch {
          // 读取失败按没有心愿处理
        }
        current.showLine(current.t('pet.proposal.desireFallback'), 3200);
        return;
      }
      case 'builtin-eat':
        if (!current.playScene('moment.eat-rice')) {
          current.showLine(current.t('pet.proposal.sceneFallback'), 2800);
        }
        return;
      case 'builtin-fat':
        if (!current.playScene('moment.called-fat')) {
          current.showLine(current.t('pet.proposal.sceneFallback'), 2800);
        }
        return;
      case 'observation-followup':
        // v7.67 M4：观察建议仅只读回应，不自动操作、不进入写通道/桌面执行器
        current.showLine(current.t('pet.proposal.observationFollowupAck'), 2800);
        current.flashExpression?.('joy', 900);
        return;
    }
  }, []);
}
