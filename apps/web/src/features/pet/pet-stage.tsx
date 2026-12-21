'use client';

import * as React from 'react';
import {
  AvatarCanvasRouter,
  MotionPreviewOverlay,
  PET_SCRIPT_ENABLED,
  ScriptDebugPanel,
  useGeneratedScripts,
  usePetProactivePlayback, useSceneContent, usePropContent,
  useScriptDirector,
  useAvatarChibi,
  type TriggerDecisionExtras,
} from '@/features/avatar';
import type { Live2dController } from '@/features/avatar';
import { PetMotionMenu } from './motion/pet-motion-menu';
import type { PetVoiceState } from '@wbfm/shared/pet';
import type { MessageKey } from '@wbfm/shared/i18n';
import {
  buildInteractionGraph,
  compileContentPackInteractions,
  DEFAULT_DO_NOT_DISTURB,
  isDoNotDisturbHour,
  isVrmAvatarId,
  type MotionMood,
} from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSettings, useSettingsSync } from '@/lib/hooks/provider';
import { useVoiceSettings } from '@/features/voice';
import { getPetBridge, openPetChatWindow } from './pet-bridge';
import { usePetSize } from './stage/settings/use-pet-size';
import { ActionExecutor } from '@/features/interaction';
import { aggregateWorkSignals, type PetWorkView } from '@wbfm/shared';
import { PetHitBody, PetHitHead } from './pet-hit-regions';
import { PetWorkBubble, isWorkBubbleVisible, type WorkBubbleMode } from './pet-work-bubble';
import { useWorkSignals } from './use-work-signals';
import { useWorkAlerts } from './use-work-alerts';
import { usePetFrameMode } from './stage/use-pet-frame-mode';
import { usePetSleep } from './stage/use-pet-sleep';
import { usePetRigReport } from './stage/presence/use-pet-rig-report';
import { usePetRoamingMotion } from './stage/roaming/use-pet-roaming-motion';
import { usePetRoamingHold } from './stage/roaming/use-pet-roaming-hold';
import { usePetWindowAnchor } from './stage/window-anchor/use-pet-window-anchor';
import { usePetRoamingConfig } from './stage/roaming/use-pet-roaming-config';
import { usePetScreenAttention } from './stage/spatial/use-pet-screen-attention';
import { useDevAttentionTarget } from './stage/spatial/use-dev-attention-target';
import { useExternalAttentionTarget } from './stage/spatial/use-external-attention-target';
import { usePetApproachAttention, type PetApproachAttentionRequest } from './stage/approach/use-pet-approach-attention';
import { selectPetStageAttentionTarget } from './stage/approach/pet-stage-attention';
import {
  TargetConfirmPrompt, TargetHighlightLayer, deriveExternalGateSignalsFromReadonlyState,
  deriveIndicatorSessionKey, mergeExternalGateSignals, useExternalIndicatorSignals,
  useTargetIndicator,
  type IndicatorCandidate, type IndicatorInvalidationReason, type IndicatorOrigin,
} from './stage/indicator';
import { reportPetUiRect, usePetHitProxy } from './stage/hit-proxy';
import { usePetBackgroundHit } from './stage/settings/use-pet-background-hit';
import { PetSubtitleBubble } from './stage/pet-subtitle-bubble';
import { PetBackground, PetFrameOverlay } from '@/features/background';
import { usePetAmbientTalk } from './stage/use-pet-ambient-talk';
import { usePetFaceAway } from './stage/use-pet-face-away';
import { usePetPointerGaze } from './stage/use-pet-pointer-gaze';
import { usePetCompanion } from './stage/companion';
import { usePetPropDebug } from './stage/debug/use-pet-prop-debug';
import { usePetStageRuntime, usePetComfort, usePetTypingReaction, usePetSelfExpression } from './stage/presence';
import { usePetDirective } from './stage/directive/hook/use-pet-directive';
import { usePetStageRigs } from './stage/directive/use-pet-stage-rigs';
import { resolvePetSubtitle } from './stage/subtitle';
import { useCurrentHour, useInteractionPreemption } from './stage/interaction/use-preemption';
import {
  applyPetPreempt, availabilityPreemptSource, isVoiceActive,
  type PetPreemptSource,
} from './stage/interaction/preemption';
import { useInteractionIntentCoordinator } from './stage/interaction/use-intent-coordinator';
import { usePetInteractionDispatch } from './stage/interaction/use-pet-interaction-dispatch';
import { usePetReunionGreeting } from './stage/interaction/use-pet-reunion-greeting';
import { PetProposalCard, reportProposalDecision, usePetLifeContext, usePetProposal, usePetProposalActions } from './stage/proposal';
import { createPerformanceSessionRuntime } from '@/features/stage/session';

/** 连续输入触发陪伴短句后的冷却（避免反复打断） */
const TYPING_LINE_COOLDOWN_MS = 10 * 60 * 1000;
const TYPING_LINES = [
  'pet.typing.line0',
  'pet.typing.line1',
  'pet.typing.line2',
] as const satisfies readonly MessageKey[];

interface Props {
  modelId: string;
  expression: import('@/features/avatar').ExpressionTag;
  voiceState: PetVoiceState;
  /** conversation 强制清空不是正常语音结束；变化时静默同步，不发 voice-end。 */
  voiceResetRevision?: number;
  subtitle: string;
  getLevel: () => number;
  /** v2.2：主窗经 IPC 中继的展示关系等级 0–3（交互门控真源） */
  relationshipLevel: number;
  /** v2.2：情绪档位（待机动作挑选） */
  mood: MotionMood;
  /** v7.7：可选 pet 注意力目标；默认 null，不改变旧 pointer/away 行为。 */
  attentionTarget?: import('@wbfm/shared/schemas').AttentionTarget | null;
  /** v7.9 Task 5：可选 approach 声明式请求；缺省不改变既有 attention 行为。 */
  approachRequest?: PetApproachAttentionRequest | null;
  /** v7.9 Task 6：指示来源；缺省有 approachRequest 视为用户明确请求，否则按后台建议门控。 */
  approachIndicatorOrigin?: IndicatorOrigin;
  /** v7.9 Task 6：可选多义候选（typed 输入）；缺省无候选来源，不自动推断。 */
  approachCandidates?: readonly IndicatorCandidate[];
  resolveAttentionScreen?: (target: import('@wbfm/shared/schemas').AttentionTarget, now: number) => import('@/features/avatar').ScreenDirection | null;
}

/**
 * 桌宠舞台（透明窗满铺）。
 *
 * 分区（互斥，全部交给手势层，无 -webkit-app-region）：
 * - 身体盒 `-webkit-app-region: drag`：系统拖拽层吞指针事件，拖拽不触发 Live2D tap
 *   （v1.0 经验：drag 区的 click 派发不可靠）；
 * - 头部盒 no-drag：单击挥手/双击回主窗/右键菜单（v1.6 单击增加摸头弹性/表情/本地短句）。
 * 两个命中盒实体在 pet-hit-regions.tsx，本组件只做接线与舞台合成。
 * v1.6 M5：久别迎接本地短句/表情、全域视线跟随、互动短句开关门控。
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
}: Props) {
  const { t } = useI18n();
  const externalAttentionTarget = useExternalAttentionTarget(modelId);
  const devAttentionTarget = useDevAttentionTarget();
  const settingsQuery = useSettings(); const settings = settingsQuery.data;
  // v6.9.2：场景道具开关在语音设置（presence 分组），由道具层按行为绑定读取
  const { settings: voiceSettings } = useVoiceSettings();
  const petSize = usePetSize();
  const chibi = useAvatarChibi();
  // v6.3 M2：机位/灯光 preset 状态（桌宠单窗）
  const stageRigs = usePetStageRigs();
  // 主窗保存设置后立即拉取新值：勿扰/互动短句等开关不再需要重开桌宠才生效
  useSettingsSync();
  const comfort = usePetComfort();
  const quiet = comfort.quiet;
  const bridge = getPetBridge(); usePetBackgroundHit(bridge);
  const controllerRef = React.useRef<Live2dController | null>(null); usePetPropDebug(controllerRef);
  const getAttentionView = React.useCallback(() =>
    (controllerRef.current as Live2dController & { attentionView?: unknown } | null)?.attentionView ?? null, []);
  const petSessionRef = React.useRef<ReturnType<typeof createPerformanceSessionRuntime> | null>(null);
  if (!petSessionRef.current) {
    petSessionRef.current = createPerformanceSessionRuntime({ scope: 'pet' });
  }
  const petSession = petSessionRef.current;
  // v3.0 P0：帧率档位 + 模型命中轮廓上报；P1：10min 无交互入睡
  // v5.7：打字期间保持清醒（睡眠/背对都让位给「用户在场」）
  const typingActiveRef = React.useRef(false);
  const frameMode = usePetFrameMode(voiceState);
  const sleep = usePetSleep(voiceState, typingActiveRef, voiceSettings?.petRoamingEnabled === true); const sleeping = sleep.sleeping;
  // v7.9 Task 5：approach 派生 attention 接线；modelId/sleeping/quiet 触发清理，优先级见 selector。
  const approachAttention = usePetApproachAttention({
    modelId,
    request: approachRequest,
    sleeping,
    quiet,
  });
  const approachUserTakeover = approachAttention.onUserTakeover;
  const effectiveAttentionTarget = selectPetStageAttentionTarget({
    explicit: attentionTarget,
    external: externalAttentionTarget,
    approach: approachAttention.attentionTarget,
    dev: devAttentionTarget,
  });
  const screenAttentionResolver = usePetScreenAttention({ target: effectiveAttentionTarget, getAttentionView });
  const resolvedAttentionScreen = resolveAttentionScreen ?? screenAttentionResolver;
  const [rigReady, setRigReady] = React.useState<{ modelId: string; tick: number } | null>(null);
  const rigReadyTick = rigReady && rigReady.modelId === modelId ? rigReady.tick : 0;
  const directiveReady = settingsQuery.status !== 'pending' && (!isVrmAvatarId(modelId) || rigReadyTick > 0);
  usePetRigReport(modelId, controllerRef, rigReadyTick);
  usePetRoamingMotion(controllerRef, modelId, directiveReady);
  usePetWindowAnchor(controllerRef, modelId, directiveReady);
  usePetRoamingConfig();
  const onModelRect = usePetHitProxy(bridge); const scriptReady = isVrmAvatarId(modelId); const generated = useGeneratedScripts(scriptReady); const scenePacks = useSceneContent(scriptReady); const propContent = usePropContent();
  const runGeneration = generated.generate;
  const onScriptPanelRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('script-panel', rect, bridge), [bridge]); const onMotionMenuRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('motion-menu', rect, bridge), [bridge]);
  const onProposalRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('interaction-proposal', rect, bridge), [bridge]);
  const [line, setLine] = React.useState<string>(''); const lineTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const showLine = React.useCallback((text: string, durationMs: number) => {
    setLine(text);
    if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
    lineTimerRef.current = setTimeout(() => setLine(''), durationMs);
  }, []);
  const clearLocalLine = React.useCallback(() => {
    if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
    lineTimerRef.current = null;
    setLine('');
  }, []);
  // v6.3 M4：表演台词单独分桶，优先级高于语音字幕与本地短句
  const [performanceLine, setPerformanceLine] = React.useState('');
  const performanceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const showPerformanceLine = React.useCallback((text: string, durationMs: number) => {
    setPerformanceLine(text);
    if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    performanceTimerRef.current = setTimeout(() => setPerformanceLine(''), durationMs);
  }, []);
  const clearPerformanceLine = React.useCallback(() => {
    if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    performanceTimerRef.current = null;
    setPerformanceLine('');
  }, []);

  React.useEffect(
    () => () => {
      if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
      if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    },
    [],
  );

  // 互动短句开关（缺省开）；关闭后摸头只保留弹性/表情，久别不迎接
  const linesEnabled = settings?.interactionLinesEnabled !== false && !quiet;
  const emotionEnabled = settings?.emotionEnabled !== false;
  // v2.2 勿扰时段（缺省开、23:00–06:00）；关闭后任何时段都可交互
  const dndEnabled = settings?.doNotDisturbEnabled !== false;
  const dndStartHour = settings?.doNotDisturbStartHour ?? DEFAULT_DO_NOT_DISTURB.startHour;
  const dndEndHour = settings?.doNotDisturbEndHour ?? DEFAULT_DO_NOT_DISTURB.endHour;

  // M0: ActionExecutor 实例——绑定 controller + showLine（台词开关关闭时只执行动作）
  const executorRef = React.useRef<ActionExecutor | null>(null);
  React.useEffect(() => {
    executorRef.current = new ActionExecutor({
      controllerRef: controllerRef as React.MutableRefObject<any>,
      showSubtitle: (key, ms) => {
        if (!linesEnabled) return;
        showLine(t(key as MessageKey), ms ?? 3200);
      },
    });
  }, [showLine, t, linesEnabled]);

  // v3.0 T0.7：剧本开关（仅 VRM；关闭时完全走旧 Resolver/ActionExecutor）
  const decisionExtrasRef = React.useRef<TriggerDecisionExtras>({ work: 'unknown', recentProps: [], recentThemes: [], usedTags: [], recentSceneIds: [], sceneMeta: {} });
  const script = useScriptDirector({
    // 导演常驻 VRM：右键菜单的内置场戏不依赖 WBFM_PET_SCRIPT；
    // 普通触发是否交给剧本仍由构建期开关控制
    enabled: isVrmAvatarId(modelId),
    triggersEnabled: PET_SCRIPT_ENABLED,
    getController: () => controllerRef.current, extraScenes: generated.scenes, packScenes: scenePacks.scenes, props: propContent.props,
    decisionContext: () => decisionExtrasRef.current,
    session: petSession,
    showSubtitle: (key, ms) => { if (!linesEnabled) return; showLine(t(key), ms ?? 3200); },
  });

  // v3.0 M1：首次见面问候 + 右键快捷动作（静音/主动说话/干饭/炸毛）
  // v6.18：右键「现编一段」主动触发 AI 生成；生成期间只给轻提示，不打断当前表演
  const generateScript = React.useCallback(async () => {
    showLine(t('pet.journal.generating'), 2400);
    const result = await runGeneration();
    if (!result) return;
    const first = result.scenes[0];
    const label = first ? (result.sceneMeta[first.id]?.theme ?? first.id) : '';
    showLine(
      result.ok
        ? t('pet.journal.generated', { title: label })
        : t('pet.journal.generateFallback', { reason: result.issues[0] ?? result.reason }),
      4200,
    );
  }, [runGeneration, showLine, t]);
  usePetCompanion({ linesEnabled, script, showLine, t, generateScript: scriptReady ? generateScript : undefined });
  const currentHour = useCurrentHour();
  const inDnd = isDoNotDisturbHour(currentHour, {
    enabled: dndEnabled,
    startHour: dndStartHour,
    endHour: dndEndHour,
  });
  // v7.12：点击/触碰交互网关——instant 微反应后按候选弹出第一人称征询，同意才执行
  const playableScene = React.useMemo(
    () => generated.scenes.find((scene) => scene.id.startsWith('gen.') && !scene.showType) ?? null,
    [generated.scenes],
  );
  const executeProposal = usePetProposalActions({
    t,
    showLine,
    playScene: script.playScene,
    improvise: generateScript,
    requestRoamingNow: () => bridge?.requestRoamingNow?.() ?? Promise.resolve(false),
    openTheater: () => { bridge?.openTheater?.(); },
    inviteChat: () => openPetChatWindow('greet'),
    selfKey: modelId,
    flashExpression: (tag, ms) => (controllerRef.current as { flashExpression?: (t: typeof tag, d: number) => void } | null)?.flashExpression?.(tag, ms),
  });
  const [lifeRevision, setLifeRevision] = React.useState(0);
  const lifeContext = usePetLifeContext({ relationshipLevel, mood }, modelId, lifeRevision);
  const proposal = usePetProposal({
    blocked: quiet || inDnd || sleeping || voiceState !== 'idle' || script.isPlaying(),
    life: lifeContext,
    availability: {
      'scene-play': scriptReady && Boolean(playableScene) && !generated.loading,
      'scene-improvise': scriptReady && !generated.loading,
      'roam-walk': voiceSettings?.petRoamingEnabled === true && typeof bridge?.requestRoamingNow === 'function',
      'theater-open': typeof bridge?.openTheater === 'function',
      'memory-share': linesEnabled && settings?.selfMemoryEnabled !== false,
      'desire-share': linesEnabled && settings?.selfMemoryEnabled !== false,
      'chat-invite': true,
      'builtin-eat': scriptReady,
      'builtin-fat': scriptReady,
    },
    playableScene: playableScene
      ? { id: playableScene.id, title: generated.sceneMeta?.[playableScene.id]?.theme ?? null }
      : null,
    execute: executeProposal,
    onDeclined: () => showLine(t('pet.proposal.declinedAck'), 2400),
    onDecision: (event) => {
      setLifeRevision((value) => value + 1);
      return reportProposalDecision(modelId, event);
    },
  });
  const holdRoaming = usePetRoamingHold(Boolean(proposal.proposal));
  // P8.8：空闲主动播放（扣预算 → 唤醒 → 演出）；交互时刷新空闲计时。
  // M3 Utility 需要工作信号，调用点移到 workView 之后。
  // v2.3：交互动画图 = 用户覆盖条目（排前）+ 内置图（剔除被停用条目）
  const graphOverrides = settings?.interactionGraphOverrides;
  const graphDisabled = settings?.interactionGraphDisabledEntryIds;
  const packInteractions = React.useMemo(
    () => compileContentPackInteractions(scenePacks.interactions ?? []),
    [scenePacks.interactions],
  );
  const interactionGraph = React.useMemo(
    () =>
      buildInteractionGraph(
        [...(graphOverrides ?? []), ...packInteractions.entries],
        graphDisabled,
      ),
    [graphOverrides, graphDisabled, packInteractions.entries],
  );

  // v2.7：工作汇报（独立于主窗页面的 SSE）
  const workEnabled = settings?.workSignalEnabled !== false;
  const workMode = (settings?.workBubbleMode ?? 'auto') as WorkBubbleMode;
  const work = useWorkSignals(workEnabled);
  const workConnected = work.snapshot ? work.connected : true;
  const workView = React.useMemo<PetWorkView>(() => {
    const view = aggregateWorkSignals(work.snapshot?.signals ?? [], work.snapshot?.approvals ?? []);
    return workEnabled && work.snapshot && !work.connected ? { ...view, base: 'disconnected', pulse: null } : view;
  }, [work.snapshot, work.connected, workEnabled]);
  useWorkAlerts(work.snapshot, settings);
  const workVisible = isWorkBubbleVisible(workView, workMode, workEnabled, workConnected);
  // v5.6：在场/舒适/首次互动运行时；working 由工作信号 + 主进程活动派生
  const { presenceState, typing, reportFirstTouch } = usePetStageRuntime({
    workState: workView.base,
    // 勿扰只压主动搭话与演出：打字/工作态是非语言反馈，用户在场时应保留
    canPlay: directiveReady && voiceState === 'idle' && !sleeping,
    quiet,
    isScriptPlaying: () => script.isPlaying(),
    controllerRef,
    session: petSession,
  });
  typingActiveRef.current = typing;
  // v7.9 Task 6：外部只读信号（meeting/game 门控与 session 失效）适配；无真实源时保持 false。
  const indicatorSessionKey = deriveIndicatorSessionKey(approachAttention.snapshot, approachAttention.generation);
  const indicatorInvalidateRef = React.useRef<((reason: IndicatorInvalidationReason) => void) | null>(null);
  const meetingWorkActive = Boolean(work.snapshot?.signals?.some((signal) =>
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
      busy: typing || workView.base === 'working' || workView.base === 'thinking',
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
  React.useEffect(() => {
    if (typing) sleep.wake();
  }, [typing, sleep.wake]);
  // v5.7：打字反应——表情/Live2D 待机动作；连续输入满 60s 后低频说一句
  const typingLineAtRef = React.useRef(0);
  const typingLineIndexRef = React.useRef(0);
  usePetTypingReaction({
    typing,
    enabled: emotionEnabled && voiceState === 'idle' && !quiet,
    controllerRef,
    isScriptPlaying: () => script.isPlaying(),
    onLongTyping: () => {
      if (!linesEnabled || inDnd) return;
      const now = Date.now();
      if (now - typingLineAtRef.current < TYPING_LINE_COOLDOWN_MS) return;
      typingLineAtRef.current = now;
      const key = TYPING_LINES[typingLineIndexRef.current % TYPING_LINES.length]!;
      typingLineIndexRef.current += 1;
      showLine(t(key), 3200);
    },
  });
  // v3.5：久无交互背对 / 点击或说话转回；v5.7 打字期间保持面向用户
  const faceAwayState = usePetFaceAway(voiceState, typing);
  const faceAway = faceAwayState.away;
  // v6.3 M1/M2/M3：外部表演指令；执行前先把背对状态转回来
  const cancelDirectives = usePetDirective({
    modelId,
    // 窗口级 ready：设置已解析（未知门控不误判）+ VRM 模型已就绪（Live2D 立即可用）。
    ready: directiveReady,
    controllerRef,
    showLine: showPerformanceLine,
    clearLine: clearPerformanceLine,
    quiet,
    sleeping,
    dnd: inDnd,
    stage: stageRigs,
    wake: faceAwayState.wake,
    translate: t,
    session: petSession,
  });
  // M3 Utility：工作信号只压成 idle/busy/unknown 三态，驱动主动播放选场
  const decisionWork = workView.base === 'disconnected' ? 'unknown' : workView.base === 'idle' || workView.base === 'success' || workView.base === 'error' ? 'idle' : 'busy';
  const markActivity = usePetProactivePlayback({
    enabled: scriptReady, canPlay: voiceState === 'idle' && !inDnd,
    voiceState, scenes: generated.scenes, script, wake: sleep.wake,
    relationshipLevel, mood, work: decisionWork, recentProps: generated.story?.recentProps ?? [],
    recentThemes: generated.story?.recentThemes ?? [], usedTags: generated.story?.usedTags ?? [],
    recentSceneIds: generated.story?.recentSceneIds ?? [], sceneMeta: generated.sceneMeta,
  });
  React.useEffect(() => {
    decisionExtrasRef.current = { work: decisionWork, recentProps: generated.story?.recentProps ?? [], recentThemes: generated.story?.recentThemes ?? [], usedTags: generated.story?.usedTags ?? [], recentSceneIds: generated.story?.recentSceneIds ?? [], sceneMeta: generated.sceneMeta };
  }, [decisionWork, generated.story, generated.sceneMeta]);
  usePetAmbientTalk({ enabled: linesEnabled && !inDnd, sleeping, voiceState, t, speak: showLine, work: decisionWork });
  // v5.8：待机时按她的心愿做一个动作 + 一句台词（服务端限流，安静/勿扰/睡眠/剧本时静默）
  usePetSelfExpression({
    enabled: linesEnabled && !inDnd && !quiet,
    sleeping,
    voiceState,
    controllerRef,
    isScriptPlaying: () => script.isPlaying(),
    speak: showLine,
  });

  const interactionCoordinator = useInteractionIntentCoordinator(modelId, petSession);
  const lastVoiceResetRef = React.useRef(voiceResetRevision);
  if (lastVoiceResetRef.current !== voiceResetRevision) {
    lastVoiceResetRef.current = voiceResetRevision;
    interactionCoordinator.resetVoice();
  }
  // v7.71 U2-1：桌宠打开时由本窗承接久别重逢，经 petSession 的 face/subtitle 通道提交并精确释放
  const reunion = usePetReunionGreeting({
    enabled: linesEnabled && emotionEnabled && !inDnd && !sleeping && voiceState === 'idle' && !script.isPlaying(),
    session: petSession, controllerRef, showLine, clearLine: clearLocalLine, t,
  });
  // 跨源接管统一走同一取消表：脚本、指令、互动 claims、重逢 claims，再清瞬态表现回安全 idle
  const applyTakeover = React.useCallback((source: PetPreemptSource) => {
    approachUserTakeover();
    applyPetPreempt(source, {
      script: (reason) => script.cancel(reason),
      directive: (reason, detail) => cancelDirectives(reason, detail),
      interaction: () => interactionCoordinator.cancelActive(),
      reunion: () => reunion.cancel(),
    });
    (controllerRef.current as { clearFlash?: () => void } | null)?.clearFlash?.();
    clearPerformanceLine();
    clearLocalLine();
  }, [approachUserTakeover, cancelDirectives, clearLocalLine, clearPerformanceLine, interactionCoordinator, reunion, script]);
  const resolveAndDispatch = usePetInteractionDispatch({
    coordinator: interactionCoordinator,
    executorRef,
    script,
    interactionGraph,
    interactionChains: packInteractions.chains,
    relationshipLevel,
    emotionEnabled,
    linesEnabled,
    mood,
    dndEnabled,
    dndStartHour,
    dndEndHour,
    voiceActive: voiceState !== 'idle',
    sleeping,
    faceAway,
    getHasTapClip: () => Boolean((controllerRef.current as any)?.tapClip),
    onVoiceStart: () => applyTakeover('voice'),
    onAvailabilityEnter: (source) => applyTakeover(
      availabilityPreemptSource(source, { sleeping, quiet, dnd: inDnd }),
    ),
    onDragBegin: () => applyTakeover('drag'),
    markActivity,
    reportFirstTouch,
  });
  const voiceActive = isVoiceActive(voiceState);
  const onLocalVoiceEdge = React.useCallback((active: boolean) => {
    resolveAndDispatch({ kind: 'system', signal: active ? 'voice-start' : 'voice-end' });
  }, [resolveAndDispatch]);
  const onAvailabilityEdge = React.useCallback((source: 'sleep' | 'quiet' | 'dnd', active: boolean) => {
    resolveAndDispatch({ kind: 'availability', source, active });
  }, [resolveAndDispatch]);
  useInteractionPreemption(
    { voiceActive, sleeping, quiet, dnd: inDnd },
    script.cancel,
    onLocalVoiceEdge,
    voiceResetRevision,
    onAvailabilityEdge,
  );
  const onDragBegin = React.useCallback(() => {
    resolveAndDispatch({ kind: 'drag', region: 'body', phase: 'begin' });
  }, [resolveAndDispatch]);
  const onBodyDragEnd = React.useCallback((phase: 'end' | 'cancel' = 'end') => {
    resolveAndDispatch({ kind: 'drag', region: 'body', phase });
  }, [resolveAndDispatch]);
  const onHeadDragBegin = React.useCallback(() => {
    resolveAndDispatch({ kind: 'drag', region: 'head', phase: 'begin' });
  }, [resolveAndDispatch]);
  const onHeadDragEnd = React.useCallback((phase: 'end' | 'cancel' = 'end') => {
    resolveAndDispatch({ kind: 'drag', region: 'head', phase });
  }, [resolveAndDispatch]);

  const { offer: offerProposal } = proposal;
  const handleHitInteraction = React.useCallback((event: Parameters<typeof resolveAndDispatch>[0]) => {
    holdRoaming();
    resolveAndDispatch(event);
    if (event.kind === 'touch') offerProposal();
  }, [holdRoaming, offerProposal, resolveAndDispatch]);
  // 全域视线跟随 + 指针重新进入窗口的节流久别信号（实现见 use-pet-pointer-gaze）
  usePetPointerGaze({ controllerRef, enabled: linesEnabled && emotionEnabled, onReenter: reunion.poke });
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-transparent" data-presence={presenceState} data-typing={typing ? '1' : '0'}>
      <div className="absolute inset-0"><PetBackground />
        <AvatarCanvasRouter
          modelId={modelId}
          expression={expression}
          getLevel={getLevel}
          speaking={voiceState === 'speaking'}
          controllerRef={controllerRef}
          onReady={() => setRigReady((prev) => ({ modelId, tick: (prev?.modelId === modelId ? prev.tick : 0) + 1 }))}
          interactive={true}
          mood={mood}
          relationshipLevel={relationshipLevel}
          frameMode={frameMode}
          sleeping={sleeping}
          faceAway={faceAway}
          attentionEnabled={true}
          attentionTarget={effectiveAttentionTarget}
          resolveAttentionScreen={resolvedAttentionScreen}
          petSize={petSize}
          chibi={chibi}
          scenePropsEnabled={voiceSettings?.petScenePropsEnabled !== false}
          cameraRig={stageRigs.cameraRig}
          lightingRig={stageRigs.lightingRig}
          onModelRect={onModelRect}
          onFrame={script.onFrame}
        />
      </div>
      <PetFrameOverlay />
      <PetHitBody
        bridge={bridge}
        controllerRef={controllerRef}
        resolveAndDispatch={handleHitInteraction}
        onDragBegin={onDragBegin}
        onDragEnd={onBodyDragEnd}
      />
      {/* v6.4 M1：双击桌宠打开独立私聊窗；工作深链仍由工作气泡自己承接 */}
      <PetHitHead
        bridge={bridge}
        controllerRef={controllerRef}
        resolveAndDispatch={handleHitInteraction}
        onDragBegin={onHeadDragBegin}
        onDragEnd={onHeadDragEnd}
        onActivate={() => openPetChatWindow()}
      />
      {!quiet && (
        <PetWorkBubble
          view={workView}
          mode={workMode}
          enabled={workEnabled}
          connected={workConnected}
          reduceMotion={settings?.workReduceMotion === true}
        />
      )}
      {/* 字幕气泡：朗读中优先显示朗读字幕（避免摸头/低语短句与语音内容错位），空闲时本地短句优先；安静模式隐藏 */}
      <PetSubtitleBubble
        text={resolvePetSubtitle({
          quiet,
          performance: performanceLine,
          speaking: voiceState === 'speaking',
          voiceSubtitle: subtitle,
          localLine: line,
        })}
        voiceState={voiceState}
        shifted={workVisible}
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
      {/* v5.7：连续输入指示（Live2D/VRM 都可见；安静模式隐藏） */}
      {typing && !quiet && (
        <div
          className="pointer-events-none absolute left-1/2 top-24 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-background/85 px-2.5 py-1 shadow-sm"
          data-testid="pet-typing-indicator"
          aria-hidden="true"
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1 w-1 animate-bounce rounded-full bg-foreground/70 motion-reduce:animate-none"
              style={{ animationDelay: `${i * 120}ms` }}
            />
          ))}
        </div>
      )}
      {proposal.proposal && (
        <PetProposalCard
          proposal={proposal.proposal}
          onAccept={proposal.accept}
          onDecline={proposal.decline}
          onNext={proposal.next}
          onDismiss={proposal.dismiss}
          onRectChange={onProposalRect}
        />
      )}
      <PetMotionMenu controllerRef={controllerRef} onRectChange={onMotionMenuRect} />{process.env.NEXT_PUBLIC_WBFM_MOTION_PREVIEW === '1' && <MotionPreviewOverlay controllerRef={controllerRef} />}
      {PET_SCRIPT_ENABLED && <ScriptDebugPanel onRectChange={onScriptPanelRect} onGenerate={generated.generate} generating={generated.loading} generationMessage={generated.message} usage={generated.usage} story={generated.story} schedule={generated.schedule} onToggleSchedule={generated.toggleSchedule} />}
    </div>
  );
}
