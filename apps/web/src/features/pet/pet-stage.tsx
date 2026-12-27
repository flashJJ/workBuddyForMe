'use client';

import * as React from 'react';
import { MotionPreviewOverlay, PET_SCRIPT_ENABLED, ScriptDebugPanel } from '@/features/avatar';
import { PetMotionMenu } from './motion/pet-motion-menu';
import { useI18n } from '@/lib/i18n/use-i18n';
import { usePetApproachAttention } from './stage/approach/use-pet-approach-attention';
import { selectPetStageAttentionTarget } from './stage/approach/pet-stage-attention';
import {
  TargetConfirmPrompt, TargetHighlightLayer, deriveExternalGateSignalsFromReadonlyState,
  deriveIndicatorSessionKey, mergeExternalGateSignals, useExternalIndicatorSignals,
  useTargetIndicator,
  type IndicatorInvalidationReason,
} from './stage/indicator';
import { PetProposalCard } from './stage/proposal';
import { resolvePetOverlayScale } from './stage/content-box';
import { usePetScreenAttention } from './stage/spatial/use-pet-screen-attention';
import { reportPetUiRect } from './stage/hit-proxy';
import { usePetStageFoundation } from './stage/assembly/use-pet-stage-foundation';
import { usePetStageWork } from './stage/assembly/use-pet-stage-work';
import { usePetStageLines } from './stage/assembly/use-pet-stage-lines';
import { usePetStagePerformance } from './stage/assembly/use-pet-stage-performance';
import { usePetStageProposal } from './stage/assembly/use-pet-stage-proposal';
import { usePetStageInteraction } from './stage/assembly/use-pet-stage-interaction';
import { PetStageAvatarLayer } from './stage/assembly/pet-stage-avatar-layer';
import { PetStageHitLayers } from './stage/assembly/pet-stage-hit-layers';
import { PetStageSpeechOverlays, PetStageTypingIndicator } from './stage/assembly/pet-stage-overlays';
import { PetObservationIndicator } from './stage/observation/observation-indicator';
import { useObservationBridgeStatus, useObservationSceneResponder } from './observation/use-pet-observation';
import {
  buildObservationHighlight,
  buildObservationPresentation,
  type ObservationHighlight,
  type ObservationPresentationProposal,
} from './observation/observation-presentation';
import { OBSERVATION_SCENE_TTL_MS, type ObservationSceneSummary } from '@wbfm/shared/schemas';
import type { PetStageProps } from './stage/assembly/pet-stage-props';

/**
 * 桌宠舞台（透明窗满铺）。
 *
 * 分区（互斥，全部交给手势层，无 -webkit-app-region）：
 * - 身体盒 `-webkit-app-region: drag`：系统拖拽层吞指针事件，拖拽不触发 Live2D tap
 *   （v1.0 经验：drag 区的 click 派发不可靠）；
 * - 头部盒 no-drag：单击挥手/双击回主窗/右键菜单（v1.6 单击增加摸头弹性/表情/本地短句）。
 * 两个命中盒实体在 pet-hit-regions.tsx，本组件只做接线与舞台合成。
 * v1.6 M5：久别迎接本地短句/表情、全域视线跟随、互动短句开关门控。
 * v7.35 M2：基础接线、表演、征询、互动与展示层按纯搬运外迁到 ./stage/use-pet-stage-* 与
 * pet-stage-* 子模块，本文件保留组件装配、approach/指示 wiring 与渲染顺序。
 */
export function PetStage({
  modelId,
  expression,
  voiceState,
  voiceResetRevision = 0,
  subtitle,
  getLevel,
  relationshipLevel,
  mood,
  attentionTarget = null,
  approachRequest,
  approachIndicatorOrigin,
  approachCandidates,
  resolveAttentionScreen,
}: PetStageProps) {
  const { t } = useI18n();
  const base = usePetStageFoundation({ modelId, voiceState, relationshipLevel, mood });
  const {
    settings, quiet, bridge, controllerRef, sleeping, externalAttentionTarget, devAttentionTarget,
    getAttentionView, generated, onScriptPanelRect, onMotionMenuRect, onProposalRect, inDnd, pseudoRect,
    voiceSettings,
  } = base;
  const overlayScale = resolvePetOverlayScale(pseudoRect);
  const overlayTopInset = PET_SCRIPT_ENABLED ? 28 : 0;
  const typingTopPx = pseudoRect.width > 0 && pseudoRect.height > 0
    ? pseudoRect.y + overlayTopInset + Math.round(48 * overlayScale)
    : undefined;

  // v7.9 Task 5：approach 派生 attention 接线；modelId/sleeping/quiet 触发清理，优先级见 selector。
  const approachAttention = usePetApproachAttention({
    modelId,
    request: approachRequest,
    sleeping,
    quiet,
  });
  const approachUserTakeover = approachAttention.onUserTakeover;
  const onApproachUserTakeover = React.useCallback(() => {
    approachUserTakeover();
  }, [approachUserTakeover]);
  const effectiveAttentionTarget = selectPetStageAttentionTarget({
    explicit: attentionTarget,
    external: externalAttentionTarget,
    approach: approachAttention.attentionTarget,
    dev: devAttentionTarget,
  });
  const screenAttentionResolver = usePetScreenAttention({ target: effectiveAttentionTarget, getAttentionView });
  const resolvedAttentionScreen = resolveAttentionScreen ?? screenAttentionResolver;

  const lines = usePetStageLines();
  const { line, showLine, clearLocalLine, performanceLine, showPerformanceLine, clearPerformanceLine } = lines;
  const work = usePetStageWork(settings);
  const workView = work.workView;
  const { workVisible } = work;
  const perf = usePetStagePerformance(base, work, { t, showLine, showPerformanceLine, clearPerformanceLine });
  const { presenceState, typing } = perf;
  const [observationSuggestion, setObservationSuggestion] = React.useState<ObservationPresentationProposal | null>(null);
  const [observationHighlight, setObservationHighlight] = React.useState<ObservationHighlight | null>(null);
  const proposalState = usePetStageProposal(base, perf, { t, showLine, observationSuggestion });
  const interaction = usePetStageInteraction(base, perf, proposalState, {
    t, showLine, clearLocalLine, clearPerformanceLine, voiceResetRevision, onApproachUserTakeover,
  });
  const { proposal, offerProposal } = proposalState;
  // v7.67 M3/M4：观察轻指示（可停止）+ 深度回应计划（轻注意→指向/高亮→接近/注视→短气泡/提案卡）
  const observationBridge = useObservationBridgeStatus();
  const observationPaused = observationBridge.status?.paused === true;
  const roamingAllowed = voiceSettings?.petRoamingEnabled === true && typeof bridge?.requestRoamingNow === 'function';
  const onObservationSurfaced = React.useCallback((scene: ObservationSceneSummary) => {
    const plan = buildObservationPresentation(scene, { roamingAllowed });
    if (!plan) return;
    const controller = controllerRef.current as { flashExpression?: (tag: 'joy', durationMs: number) => void } | null;
    controller?.flashExpression?.('joy', 900);
    setObservationHighlight(plan.highlight ? buildObservationHighlight(scene, t('voiceObservation.highlightLabel')) : null);
    if (plan.approach === 'approach') {
      const requestRoam = bridge?.requestRoamingNow;
      if (requestRoam) void requestRoam().catch(() => { /* 忽略：接近失败不阻断短气泡 */ });
    }
    showLine(plan.bubble, 6000);
    setObservationSuggestion(plan.proposal);
  }, [roamingAllowed, bridge, controllerRef, showLine, t]);

  // v7.9 Task 6：外部只读信号（meeting/game 门控与 session 失效）适配；无真实源时保持 false。
  const indicatorSessionKey = deriveIndicatorSessionKey(approachAttention.snapshot, approachAttention.generation);
  const indicatorInvalidateRef = React.useRef<((reason: IndicatorInvalidationReason) => void) | null>(null);
  const meetingWorkActive = Boolean(work.work.snapshot?.signals?.some((signal) =>
    signal.source === 'meeting' && (signal.outcome === 'running' || signal.outcome === 'waiting')));
  const externalIndicator = useExternalIndicatorSignals({
    sessionKey: indicatorSessionKey,
    onInvalidate: (reason) => { indicatorInvalidateRef.current?.(reason); },
    gateSignals: deriveExternalGateSignalsFromReadonlyState({
      meeting: { status: meetingWorkActive ? 'active' : 'idle' },
    }),
  });
  // v7.9 Task 6：指示/确认只在 approach 会话活跃时出现；无会话 view 恒 null，不改变既有渲染。
  const approachIndicator = useTargetIndicator({
    snapshot: approachAttention.snapshot,
    generation: approachAttention.generation,
    candidates: approachCandidates ?? approachAttention.candidates,
    origin: approachIndicatorOrigin ?? approachAttention.origin,
    gate: mergeExternalGateSignals({
      sleeping, quiet, dnd: inDnd,
      voiceActive: voiceState !== 'idle',
      speaking: voiceState === 'speaking',
      busy: typing || workView.base === 'working',
    }, externalIndicator.gateSignals),
    actions: {
      onConfirm: () => {
        if (approachAttention.phase === 'arrived' || approachAttention.phase === 'indicating' ||
            approachAttention.phase === 'looking') approachAttention.confirmArrival();
      },
      onReselect: () => { approachAttention.cancel('reselect'); },
      onCancel: ({ reason }) => { approachAttention.cancel(reason); },
    },
  });
  React.useEffect(() => {
    indicatorInvalidateRef.current = approachIndicator.invalidate;
    return () => { indicatorInvalidateRef.current = null; };
  }, [approachIndicator.invalidate]);
  React.useEffect(() => {
    const prompt = approachIndicator.view?.promptVisible ? approachIndicator.promptPlacement : null;
    reportPetUiRect('target-confirm-prompt', prompt
      ? { x: prompt.x, y: prompt.y, width: prompt.width, height: prompt.height }
      : null, bridge);
    return () => { reportPetUiRect('target-confirm-prompt', null, bridge); };
  }, [approachIndicator.view?.promptVisible, approachIndicator.promptPlacement, bridge]);
  const onObservationCleared = React.useCallback(() => {
    setObservationSuggestion(null);
    setObservationHighlight(null);
  }, []);
  useObservationSceneResponder({
    onSurfaced: onObservationSurfaced,
    onCleared: onObservationCleared,
    gates: {
      quiet: quiet || inDnd || sleeping,
      typing,
      privacy: (voiceSettings?.petPrivacyMode ?? 'off') !== 'off',
      meeting: meetingWorkActive || externalIndicator.gateSignals.meeting,
      userPaused: observationPaused,
      occupied: voiceState !== 'idle' || typing || Boolean(proposal.proposal) || Boolean(approachIndicator.view),
    },
    paused: observationPaused,
  });
  React.useEffect(() => {
    if (!observationSuggestion) return;
    offerProposal();
  }, [observationSuggestion, offerProposal]);
  React.useEffect(() => {
    // v7.67 M5：观察建议随 120 秒短 TTL / 暂停 / 静默失效，不引用过期摘要
    if (!observationSuggestion) return;
    if (observationPaused || quiet || sleeping) {
      setObservationSuggestion(null);
      setObservationHighlight(null);
      return;
    }
    const timer = window.setTimeout(() => setObservationSuggestion(null), OBSERVATION_SCENE_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [observationSuggestion, observationPaused, quiet, sleeping]);
  React.useEffect(() => {
    if (!observationHighlight) return;
    if (quiet || sleeping) { setObservationHighlight(null); return; }
    const timer = window.setTimeout(() => setObservationHighlight(null), 8000);
    return () => window.clearTimeout(timer);
  }, [observationHighlight, quiet, sleeping]);

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-transparent"
      data-presence={presenceState}
      data-typing={typing ? '1' : '0'}
      onContextMenu={(event) => {
        // 真机修复：命中盒之外的可见区域（背景画框/伪窗口边缘）右键也弹出桌宠菜单
        event.preventDefault();
        bridge?.showMenu();
      }}
    >
      <PetStageAvatarLayer
        base={base} perf={perf} expression={expression} getLevel={getLevel}
        attentionTarget={effectiveAttentionTarget}
        resolveAttentionScreen={resolvedAttentionScreen}
        pseudoRect={pseudoRect}
      />
      <PetStageHitLayers
        bridge={bridge} controllerRef={controllerRef}
        handleHitInteraction={interaction.handleHitInteraction} interaction={interaction}
        pseudoRect={pseudoRect}
      />
      <PetStageSpeechOverlays
        quiet={quiet} work={work} reduceMotion={settings?.workReduceMotion === true}
        voiceState={voiceState} subtitle={subtitle}
        performanceLine={performanceLine} line={line} workVisible={workVisible}
        pseudoRect={pseudoRect}
        topInset={overlayTopInset}
      />
      {/* v7.9 Task 6：非拦截目标高亮与最小确认（仅 approach 会话活跃时渲染） */}
      {approachIndicator.view && (
        <TargetHighlightLayer
          view={approachIndicator.view}
          geometry={approachIndicator.geometry}
          labelPlacement={approachIndicator.labelPlacement}
        />
      )}
      {approachIndicator.view?.promptVisible && (
        <TargetConfirmPrompt
          view={approachIndicator.view}
          placement={approachIndicator.promptPlacement}
          selectedCandidateId={approachIndicator.selectedCandidateId}
          onSelectCandidate={approachIndicator.selectCandidate}
          onConfirm={approachIndicator.confirm}
          onReselect={approachIndicator.reselect}
          onCancel={() => approachIndicator.cancel('user-cancelled')}
        />
      )}
      {/* v7.67 M4：观察目标复用 v7.9 只读高亮层标签（无可靠投影时仅标签，不伪造坐标/框） */}
      {observationHighlight && !approachIndicator.view && (
        <TargetHighlightLayer view={observationHighlight.view} geometry={observationHighlight.geometry} />
      )}
      {/* v7.67 M3：观察中轻指示（不抢焦点、不拦截鼠标；执行中可停止） */}
      <PetObservationIndicator
        active={observationBridge.status?.observing === true}
        onStop={observationBridge.stop}
      />
      {/* v5.7：连续输入指示（Live2D/VRM 都可见；安静模式隐藏） */}
      <PetStageTypingIndicator typing={typing} quiet={quiet} topPx={typingTopPx} scale={overlayScale} />
      {proposal.proposal && (
        <PetProposalCard
          proposal={proposal.proposal}
          onAccept={proposal.accept}
          onDecline={proposal.decline}
          onNext={proposal.next}
          onDismiss={proposal.dismiss}
          onRectChange={onProposalRect}
          bounds={pseudoRect}
        />
      )}
      <PetMotionMenu controllerRef={controllerRef} onRectChange={onMotionMenuRect} bounds={pseudoRect} />{process.env.NEXT_PUBLIC_WBFM_MOTION_PREVIEW === '1' && <MotionPreviewOverlay controllerRef={controllerRef} />}
      {PET_SCRIPT_ENABLED && <ScriptDebugPanel bounds={pseudoRect} uiScale={overlayScale} onRectChange={onScriptPanelRect} onGenerate={generated.generate} generating={generated.loading} generationMessage={generated.message} usage={generated.usage} story={generated.story} schedule={generated.schedule} onToggleSchedule={generated.toggleSchedule} />}
    </div>
  );
}
