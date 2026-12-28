'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { OBSERVATION_SCENE_TTL_MS } from '@wbfm/shared/schemas';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import {
  buildObservationHighlight,
  buildObservationPresentation,
  type ObservationHighlight,
  type ObservationPresentationProposal,
} from '../../observation/observation-presentation';
import type { PetProposalHandle } from '../proposal';

/** 观察短气泡展示时长（与舞台 showLine 同步） */
export const OBSERVATION_BUBBLE_DURATION_MS = 6_000;
/** 观察指向/高亮标签展示时长 */
export const OBSERVATION_HIGHLIGHT_DURATION_MS = 8_000;

interface ObservationSlotInput {
  t: (key: MessageKey) => string;
  roamingAllowed: boolean;
  bridge?: { requestRoamingNow?: () => Promise<unknown> } | null;
  controllerRef: { readonly current: unknown };
  showLine: (text: string, durationMs: number) => void;
  /** 当前舞台本地短句文本：用于 clear 时只清观察自己写入的气泡，不误清其他互动台词 */
  line?: string;
  /** 硬门禁清空观察槽时同步清掉观察短气泡（若仍处于观察气泡展示期） */
  clearLine?: () => void;
  proposal: PetProposalHandle;
  setSuggestion: React.Dispatch<React.SetStateAction<ObservationPresentationProposal | null>>;
}

/**
 * v7.68 M2：观察单展示槽（提案卡 + 指向高亮 + 短气泡共用）。
 * - 槽占用期间 slotBusy=true，队列不出队下一个；新观察展示不覆盖当前观察展示（由 responder 门控）；
 * - 槽释放：气泡/高亮到期、提案回答/关闭/自动收起、TTL 到期、硬门禁清空；
 * - 不产生任何写操作/工具调用。
 */
export function useObservationSlot(input: ObservationSlotInput): {
  highlight: ObservationHighlight | null;
  slotBusy: boolean;
  surface: (scene: ObservationSceneSummary) => void;
  clear: () => void;
} {
  const [highlight, setHighlight] = React.useState<ObservationHighlight | null>(null);
  const [bubble, setBubble] = React.useState(false);
  const [revision, setRevision] = React.useState(0);
  const latestRef = React.useRef(input);
  latestRef.current = input;
  const replacingRef = React.useRef(false);
  const bubbleRef = React.useRef(false);
  const bubbleTextRef = React.useRef('');

  const observationProposalVisible = input.proposal.proposal?.candidate.id === 'observation-followup';
  const slotBusy = Boolean(highlight) || bubble || observationProposalVisible;

  React.useEffect(() => {
    if (revision === 0) return;
    const { setSuggestion } = latestRef.current;
    const bubbleTimer = setTimeout(() => {
      bubbleRef.current = false;
      setBubble(false);
    }, OBSERVATION_BUBBLE_DURATION_MS);
    const highlightTimer = setTimeout(() => setHighlight(null), OBSERVATION_HIGHLIGHT_DURATION_MS);
    const ttlTimer = setTimeout(() => {
      setSuggestion(null);
      setHighlight(null);
      bubbleRef.current = false;
      setBubble(false);
    }, OBSERVATION_SCENE_TTL_MS);
    return () => {
      clearTimeout(bubbleTimer);
      clearTimeout(highlightTimer);
      clearTimeout(ttlTimer);
    };
  }, [revision]);

  // 提案卡被回答/关闭/自动收起：清掉对应观察建议数据，避免过期摘要被后续交互引用
  const previousProposalVisibleRef = React.useRef(false);
  React.useEffect(() => {
    const previous = previousProposalVisibleRef.current;
    previousProposalVisibleRef.current = observationProposalVisible;
    if (previous && !observationProposalVisible) {
      if (replacingRef.current) {
        replacingRef.current = false;
        return;
      }
      latestRef.current.setSuggestion(null);
    }
  }, [observationProposalVisible]);

  // 全部可见展示结束后槽位空闲：清掉残余建议数据
  const previousBusyRef = React.useRef(false);
  React.useEffect(() => {
    const previous = previousBusyRef.current;
    previousBusyRef.current = slotBusy;
    if (previous && !slotBusy) {
      latestRef.current.setSuggestion(null);
      setHighlight(null);
      bubbleRef.current = false;
      setBubble(false);
    }
  }, [slotBusy]);

  const clear = React.useCallback(() => {
    const { proposal, setSuggestion, clearLine } = latestRef.current;
    replacingRef.current = false;
    setSuggestion(null);
    setHighlight(null);
    if (bubbleRef.current) {
      bubbleRef.current = false;
      if (latestRef.current.line === bubbleTextRef.current) clearLine?.();
    }
    setBubble(false);
    setRevision(0);
    if (proposal.proposal?.candidate.id === 'observation-followup') proposal.clearSession();
  }, []);

  const surface = React.useCallback((scene: ObservationSceneSummary) => {
    const current = latestRef.current;
    const plan = buildObservationPresentation(scene, { roamingAllowed: current.roamingAllowed });
    if (!plan) return;
    if (current.proposal.proposal?.candidate.id === 'observation-followup') {
      replacingRef.current = true;
      current.proposal.clearSession();
    }
    const controller = current.controllerRef.current as { flashExpression?: (tag: 'joy', durationMs: number) => void } | null;
    controller?.flashExpression?.('joy', 900);
    current.setSuggestion(plan.proposal);
    setHighlight(plan.highlight ? buildObservationHighlight(scene, current.t('voiceObservation.highlightLabel')) : null);
    bubbleRef.current = true;
    bubbleTextRef.current = plan.bubble;
    setBubble(true);
    setRevision((value) => value + 1);
    if (plan.approach === 'approach') {
      const requestRoam = current.bridge?.requestRoamingNow;
      if (requestRoam) void requestRoam().catch(() => { /* 忽略：接近失败不阻断短气泡 */ });
    }
    current.showLine(plan.bubble, OBSERVATION_BUBBLE_DURATION_MS);
  }, []);

  return { highlight, slotBusy, surface, clear };
}
