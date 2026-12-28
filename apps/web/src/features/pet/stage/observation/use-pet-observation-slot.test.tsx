// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ObservationSceneEvent, WbfmObservationBridge } from '@wbfm/shared/observation';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import type { ObservationPresentationProposal } from '../../observation/observation-presentation';
import { useObservationSceneResponder } from '../../observation/use-pet-observation';
import type { PetProposalHandle, ProposalCandidate } from '../proposal';
import { usePetProposal } from '../proposal';
import {
  OBSERVATION_BUBBLE_DURATION_MS,
  OBSERVATION_HIGHLIGHT_DURATION_MS,
  useObservationSlot,
} from './use-pet-observation-slot';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: Date.now(),
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:slot111',
    summary: '用户在报销页面填写金额',
    salience: 'normal',
    sensitive: false,
    targets: [{ label: '金额输入框', confidence: 0.9 }],
    suggestion: { kind: 'guide', text: '需要帮你核对报销字段吗？' },
    displayId: '1',
    geometryVersion: 2,
    ...overrides,
  };
}

function proposalHandle(): PetProposalHandle & { proposal: PetProposalHandle['proposal'] } {
  const handle: PetProposalHandle & { proposal: PetProposalHandle['proposal'] } = {
    proposal: null,
    offer: vi.fn(() => true),
    clearSession: vi.fn(() => { handle.proposal = null; }),
    accept: vi.fn(),
    decline: vi.fn(),
    next: vi.fn(),
    dismiss: vi.fn(),
  };
  return handle;
}

const observationView = {
  candidate: { id: 'observation-followup' } as ProposalCandidate,
  hasMore: false,
};

describe('useObservationSlot（v7.68 M2 单展示槽）', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('surface 占用单槽：提案+高亮+短气泡；气泡 6 秒/高亮 8 秒到期后槽释放并清掉建议数据', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const flashExpression = vi.fn();
    const showLine = vi.fn();
    const requestRoamingNow = vi.fn(async () => true);
    const handle = proposalHandle();
    const controllerRef = { current: { flashExpression } };
    const { result } = renderHook(() => {
      const [suggestion, setSuggestion] = React.useState<ObservationPresentationProposal | null>(null);
      const slot = useObservationSlot({
        t: (key) => String(key),
        roamingAllowed: true,
        bridge: { requestRoamingNow },
        controllerRef,
        showLine,
        proposal: handle,
        setSuggestion,
      });
      return { suggestion, slot };
    });

    act(() => { result.current.slot.surface(scene()); });
    expect(flashExpression).toHaveBeenCalledWith('joy', 900);
    expect(showLine).toHaveBeenCalledWith('用户在报销页面填写金额', OBSERVATION_BUBBLE_DURATION_MS);
    expect(requestRoamingNow).toHaveBeenCalledTimes(1);
    expect(result.current.slot.slotBusy).toBe(true);
    expect(result.current.slot.highlight?.view.overlayLabel).toBe('voiceObservation.highlightLabel：金额输入框');
    expect(result.current.suggestion?.suggestionText).toBe('需要帮你核对报销字段吗？');

    act(() => { vi.advanceTimersByTime(OBSERVATION_BUBBLE_DURATION_MS); });
    expect(result.current.slot.slotBusy).toBe(true);
    expect(result.current.slot.highlight).not.toBeNull();
    expect(result.current.suggestion).not.toBeNull();

    act(() => { vi.advanceTimersByTime(OBSERVATION_HIGHLIGHT_DURATION_MS - OBSERVATION_BUBBLE_DURATION_MS); });
    expect(result.current.slot.highlight).toBeNull();
    expect(result.current.slot.slotBusy).toBe(false);
    expect(result.current.suggestion).toBeNull();
  });

  it('观察提案卡占用槽位；槽释放（回答/关闭/自动收起）后清掉旧建议；user_once 替换观察自身旧提案', () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000);
    const handle = proposalHandle();
    const showLine = vi.fn();
    const { result, rerender } = renderHook(({ proposal }) => {
      const [suggestion, setSuggestion] = React.useState<ObservationPresentationProposal | null>(null);
      const slot = useObservationSlot({
        t: (key) => String(key),
        roamingAllowed: false,
        bridge: null,
        controllerRef: { current: null },
        showLine,
        proposal,
        setSuggestion,
      });
      return { suggestion, slot };
    }, { initialProps: { proposal: handle } });

    // 首个观察展示 → 提案卡随后可见
    act(() => { result.current.slot.surface(scene({ summary: '第一个场景', fingerprint: 'obs:first' })); });
    handle.proposal = observationView;
    rerender({ proposal: handle });
    expect(result.current.slot.slotBusy).toBe(true);

    // 槽忙期间新观察展示到达：槽 busy 不覆盖当前提案/高亮（此处仅验证槽层替换；队列门控由 responder 负责）
    act(() => { vi.advanceTimersByTime(OBSERVATION_HIGHLIGHT_DURATION_MS); });
    expect(result.current.slot.highlight).toBeNull();
    expect(result.current.slot.slotBusy).toBe(true);
    expect(result.current.suggestion?.summary).toBe('第一个场景');

    // 新观测替换观察自身旧提案：clearSession 关闭旧卡，新建议不被误清
    act(() => { result.current.slot.surface(scene({ summary: '第二个场景', fingerprint: 'obs:second' })); });
    expect(handle.clearSession).toHaveBeenCalledTimes(1);
    rerender({ proposal: handle });
    expect(result.current.suggestion?.summary).toBe('第二个场景');
    expect(result.current.slot.slotBusy).toBe(true);

    // 新卡可见并占用槽位：等待气泡/高亮到期后仍由提案卡保持槽忙
    handle.proposal = observationView;
    rerender({ proposal: handle });
    act(() => { vi.advanceTimersByTime(OBSERVATION_HIGHLIGHT_DURATION_MS); });
    expect(result.current.slot.highlight).toBeNull();
    expect(result.current.slot.slotBusy).toBe(true);

    // 用户关闭提案卡：建议数据清空、槽释放
    handle.proposal = null;
    rerender({ proposal: handle });
    expect(result.current.suggestion).toBeNull();
    expect(result.current.slot.slotBusy).toBe(false);

    // clear（硬门禁/暂停）：清掉槽位并关闭观察提案卡
    handle.proposal = observationView;
    rerender({ proposal: handle });
    act(() => { result.current.slot.clear(); });
    expect(handle.clearSession).toHaveBeenCalledTimes(2);
    expect(result.current.slot.slotBusy).toBe(false);
    expect(result.current.suggestion).toBeNull();
    expect(result.current.slot.highlight).toBeNull();
  });

  it('硬门禁/清除立即收起观察短气泡并关闭观察提案卡；不误清其他互动台词', () => {
    vi.useFakeTimers();
    vi.setSystemTime(25_000);
    const handle = proposalHandle();
    const clearLine = vi.fn();
    const { result } = renderHook(() => {
      const [suggestion, setSuggestion] = React.useState<ObservationPresentationProposal | null>(null);
      const [line, setLine] = React.useState('');
      const slot = useObservationSlot({
        t: (key) => String(key),
        roamingAllowed: false,
        bridge: null,
        controllerRef: { current: null },
        showLine: (text) => setLine(text),
        line,
        clearLine: () => { clearLine(); setLine(''); },
        proposal: handle,
        setSuggestion,
      });
      return { suggestion, slot, setLine };
    });
    act(() => { result.current.slot.surface(scene({ fingerprint: 'obs:gate1' })); });
    handle.proposal = observationView;
    expect(result.current.slot.slotBusy).toBe(true);
    act(() => { result.current.slot.clear(); });
    expect(clearLine).toHaveBeenCalledTimes(1);
    expect(handle.clearSession).toHaveBeenCalledTimes(1);
    expect(result.current.suggestion).toBeNull();
    expect(result.current.slot.highlight).toBeNull();
    expect(result.current.slot.slotBusy).toBe(false);

    // 其他互动台词覆盖了观察气泡时，clear 不得误清
    act(() => { result.current.slot.surface(scene({ fingerprint: 'obs:gate2' })); });
    act(() => { result.current.setLine('摸头回应'); });
    act(() => { result.current.slot.clear(); });
    expect(clearLine).toHaveBeenCalledTimes(1);
  });

  it('集成：槽忙不覆盖当前观察提案，槽释放后按队列优先级出队且不被全局冷却吞掉', () => {
    vi.useFakeTimers();
    vi.setSystemTime(30_000);
    let sceneListener: ((event: ObservationSceneEvent) => void) | null = null;
    const bridge: Partial<WbfmObservationBridge> = {
      onScene: (cb) => { sceneListener = cb; return () => { sceneListener = null; }; },
    };
    window.wbfm = { ...window.wbfm, observation: bridge as WbfmObservationBridge };
    const showLine = vi.fn();
    const execute = vi.fn();
    const { result } = renderHook(() => {
      const [suggestion, setSuggestion] = React.useState<ObservationPresentationProposal | null>(null);
      const proposal = usePetProposal({
        blocked: false,
        availability: { 'observation-followup': true },
        observation: suggestion,
        execute,
        now: () => Date.now(),
        random: () => 0,
      });
      const slot = useObservationSlot({
        t: (key) => String(key),
        roamingAllowed: false,
        bridge: null,
        controllerRef: { current: null },
        showLine,
        proposal,
        setSuggestion,
      });
      useObservationSceneResponder({
        onSurfaced: slot.surface,
        onCleared: slot.clear,
        gates: { slotBusy: slot.slotBusy },
        paused: false,
      });
      const offerObservation = proposal.offer;
      React.useEffect(() => {
        if (!suggestion) return;
        offerObservation({ bypassGap: true, preferredId: 'observation-followup' });
      }, [suggestion, offerObservation]);
      return { suggestion, slot, proposal };
    });

    act(() => {
      sceneListener?.({ scene: scene({ fingerprint: 'obs:normal1', summary: '普通场景' }), trigger: 'scheduled' });
    });
    expect(result.current.suggestion?.summary).toBe('普通场景');
    expect(result.current.proposal.proposal?.candidate.id).toBe('observation-followup');
    expect(result.current.slot.slotBusy).toBe(true);

    // 槽忙期间 high 到达：不覆盖当前展示，排队等待
    act(() => {
      sceneListener?.({
        scene: scene({
          fingerprint: 'obs:high1',
          summary: '高价值场景',
          salience: 'high',
          at: Date.now(),
          suggestion: { kind: 'check', text: '要帮你看一下关键字段吗？' },
        }),
        trigger: 'scheduled',
      });
    });
    expect(result.current.suggestion?.summary).toBe('普通场景');
    expect(result.current.proposal.proposal?.candidate.id).toBe('observation-followup');

    // 气泡/高亮到期，但提案卡仍在 → 槽仍忙
    act(() => { vi.advanceTimersByTime(OBSERVATION_HIGHLIGHT_DURATION_MS); });
    expect(result.current.slot.highlight).toBeNull();
    expect(result.current.slot.slotBusy).toBe(true);
    expect(result.current.suggestion?.summary).toBe('普通场景');

    // 用户关闭提案卡 → 槽释放 → 队列 drain 出队 high，且不被 normal 的全局 5 分钟冷却拦截
    act(() => { result.current.proposal.dismiss(); });
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.suggestion?.summary).toBe('高价值场景');
    expect(result.current.proposal.proposal?.candidate.id).toBe('observation-followup');

    if (window.wbfm) delete window.wbfm.observation;
  });
});
