'use client';

import * as React from 'react';
import type { LifeDecisionOutcome } from '@wbfm/shared/pet-life';
import {
  buildProposalCandidates,
  filterAvailableProposalCandidates,
  orderProposalCandidates,
  type ProposalActionId,
  type ProposalAvailability,
  type ProposalCandidate,
  type ProposalLifeContext,
  type ProposalSceneInfo,
} from './proposal-logic';

/** 两次提议之间的最小间隔：避免每一下点击都弹问句 */
export const PROPOSAL_GLOBAL_GAP_MS = 15_000;
/** 征询卡自动收起时间；收起不扣动作冷却 */
export const PROPOSAL_AUTO_DISMISS_MS = 16_000;

export interface PetProposalDecisionEvent {
  candidate: ProposalCandidate;
  outcome: LifeDecisionOutcome;
}

export interface UsePetProposalOptions {
  /** 安静/勿扰/睡眠/语音/剧本播放中：暂不提议 */
  blocked: boolean;
  availability: ProposalAvailability;
  playableScene?: ProposalSceneInfo | null;
  /** v7.67 M4：观察建议（仅只读征询卡） */
  observation?: { summary: string; suggestionText: string } | null;
  /** v7.12 Task 4：角色圣经 + 人生之书情境；提供时按 Life Director 本地评分排序 */
  life?: ProposalLifeContext | null;
  /** 用户点“好呀”后执行；错误由执行器自行提示 */
  execute: (candidate: ProposalCandidate) => Promise<void> | void;
  /** 用户拒绝后的角色化回应（例如“好吧，那我先不打扰你啦。”） */
  onDeclined?: () => void;
  /** v7.12 Task 4：接受/拒绝/完成/中断时回调，供决策日志与人生落账；接受会短暂等待其落账再执行 */
  onDecision?: (event: PetProposalDecisionEvent) => Promise<void> | void;
  now?: () => number;
  random?: () => number;
  globalGapMs?: number;
  autoDismissMs?: number;
}

export interface PetProposalView {
  candidate: ProposalCandidate;
  hasMore: boolean;
}

export interface PetProposalHandle {
  proposal: PetProposalView | null;
  offer: (options?: { bypassGap?: boolean; preferredId?: ProposalActionId }) => boolean;
  /** v7.68：仅关闭当前征询会话（不更新全局最小间隔），供观察队列替换观察自身旧提案 */
  clearSession: () => void;
  accept: () => void;
  decline: () => void;
  next: () => void;
  dismiss: () => void;
}

interface ProposalSession {
  current: ProposalCandidate;
  rest: ProposalCandidate[];
}

/**
 * v7.12 交互网关征询状态机：
 * - 点击/触碰触发 offer；有待提议动作且不在门禁/冷却中时展示第一人称问句；
 * - 接受→执行并进入行为冷却；拒绝→进入拒绝冷却并给出角色回应；
 * - 换个→轮换候选；自动收起/主动关闭不扣冷却。
 */
export function usePetProposal(options: UsePetProposalOptions): PetProposalHandle {
  const latest = React.useRef(options);
  latest.current = options;
  const [session, setSession] = React.useState<ProposalSession | null>(null);
  const sessionRef = React.useRef<ProposalSession | null>(null);
  sessionRef.current = session;
  const availableAtRef = React.useRef<Record<string, number>>({});
  const lastOfferedAtRef = React.useRef(0);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const readNow = React.useCallback((): number => {
    const clock = latest.current.now;
    return clock ? clock() : Date.now();
  }, []);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const close = React.useCallback(() => {
    clearTimer();
    sessionRef.current = null;
    setSession(null);
  }, [clearTimer]);

  const scheduleDismiss = React.useCallback(() => {
    clearTimer();
    const delay = latest.current.autoDismissMs ?? PROPOSAL_AUTO_DISMISS_MS;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      lastOfferedAtRef.current = readNow();
      setSession(null);
    }, delay);
  }, [clearTimer, readNow]);

  const eligibleCandidates = React.useCallback((): ProposalCandidate[] => {
    const current = latest.current;
    const all = buildProposalCandidates({
      availability: current.availability,
      playableScene: current.playableScene ?? null,
      observation: current.observation ?? null,
    });
    return filterAvailableProposalCandidates(all, availableAtRef.current, readNow());
  }, [readNow]);

  const offer = React.useCallback((options?: { bypassGap?: boolean; preferredId?: ProposalActionId }): boolean => {
    if (sessionRef.current) return false;
    const current = latest.current;
    if (current.blocked) return false;
    const now = readNow();
    const gap = current.globalGapMs ?? PROPOSAL_GLOBAL_GAP_MS;
    if (!options?.bypassGap && now - lastOfferedAtRef.current < gap) return false;
    const candidates = eligibleCandidates();
    if (candidates.length === 0) return false;
    const ordered = orderProposalCandidates(candidates, current.random ?? Math.random, current.life ?? null);
    // 显式优先候选：置顶展示；若首选候选处于冷却/不可用则静默，不回落普通人生提案
    if (options?.preferredId) {
      const preferredIndex = ordered.findIndex((candidate) => candidate.id === options.preferredId);
      if (preferredIndex < 0) return false;
      if (preferredIndex > 0) {
        const [preferred] = ordered.splice(preferredIndex, 1);
        if (preferred) ordered.unshift(preferred);
      }
    }
    const nextSession: ProposalSession = {
      current: ordered[0]!,
      rest: ordered.slice(1),
    };
    lastOfferedAtRef.current = now;
    sessionRef.current = nextSession;
    setSession(nextSession);
    scheduleDismiss();
    return true;
  }, [eligibleCandidates, readNow, scheduleDismiss]);

  const notifyDecision = React.useCallback(
    (candidate: ProposalCandidate, outcome: LifeDecisionOutcome): Promise<void> | void => {
      try {
        return latest.current.onDecision?.({ candidate, outcome });
      } catch {
        // 落账回调异常不得阻断桌宠交互
        return undefined;
      }
    },
    [],
  );

  const accept = React.useCallback(() => {
    const active = sessionRef.current;
    if (!active) return;
    const candidate = active.current;
    const now = readNow();
    availableAtRef.current[candidate.id] = now + candidate.cooldownMs;
    close();
    const acceptedDecision = Promise.resolve(notifyDecision(candidate, 'accepted')).catch(() => { /* 决策落账失败不阻断后续动作执行 */ });
    // 先让 accepted 落账（最多等 350ms，服务不可用不阻塞动作），避免小剧场等关窗动作落账乱序/丢失
    const acceptedSettled = Promise.race([
      acceptedDecision,
      new Promise<void>((resolve) => { setTimeout(resolve, 350); }),
    ]);
    void acceptedSettled
      .then(() => latest.current.execute(candidate))
      .then(
        () => notifyDecision(candidate, 'completed'),
        () => notifyDecision(candidate, 'interrupted'),
      );
  }, [close, notifyDecision, readNow]);

  const decline = React.useCallback(() => {
    const active = sessionRef.current;
    if (!active) return;
    const candidate = active.current;
    const now = readNow();
    availableAtRef.current[candidate.id] = now + candidate.declineCooldownMs;
    close();
    lastOfferedAtRef.current = now;
    notifyDecision(candidate, 'declined');
    latest.current.onDeclined?.();
  }, [close, notifyDecision, readNow]);

  const next = React.useCallback(() => {
    const active = sessionRef.current;
    if (!active || active.rest.length === 0) return;
    const [candidate, ...rest] = active.rest;
    const nextSession: ProposalSession = { current: candidate!, rest };
    sessionRef.current = nextSession;
    setSession(nextSession);
    scheduleDismiss();
  }, [scheduleDismiss]);

  const dismiss = React.useCallback(() => {
    close();
    lastOfferedAtRef.current = readNow();
  }, [close, readNow]);

  // 进入勿扰/睡眠/播放等门禁时收起未回答的征询
  React.useEffect(() => {
    if (options.blocked && sessionRef.current) dismiss();
  }, [options.blocked, dismiss]);

  React.useEffect(() => () => clearTimer(), [clearTimer]);

  const proposal: PetProposalView | null = session
    ? { candidate: session.current, hasMore: session.rest.length > 0 }
    : null;

  return { proposal, offer, clearSession: close, accept, decline, next, dismiss };
}
