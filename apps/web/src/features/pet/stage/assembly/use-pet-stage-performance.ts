'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { isVrmAvatarId } from '@wbfm/shared/schemas';
import {
  PET_SCRIPT_ENABLED,
  usePetProactivePlayback,
  useScriptDirector,
  type TriggerDecisionExtras,
} from '@/features/avatar';
import { ActionExecutor, type ControllerLike } from '@/features/interaction';
import { usePetCompanion } from '../companion';
import { usePetStageRuntime, usePetTypingReaction, usePetSelfExpression } from '../presence';
import { usePetAmbientTalk } from '../use-pet-ambient-talk';
import { usePetFaceAway } from '../use-pet-face-away';
import { usePetDirective } from '../directive/hook/use-pet-directive';
import {
  PRESENCE_RETURN_COOLDOWN_MS,
  PRESENCE_RETURN_LINES,
  TYPING_LINE_COOLDOWN_MS,
  TYPING_LINES,
} from './use-pet-stage-lines';
import type { PetStageFoundation } from './use-pet-stage-foundation';
import type { PetStageWork } from './use-pet-stage-work';

interface PetStagePerformanceInput {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  showLine: (text: string, durationMs: number) => void;
  showPerformanceLine: (text: string, durationMs: number) => void;
  clearPerformanceLine: () => void;
}

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的表演/存在感接线（ActionExecutor、剧本导演、
 * 现编脚本、陪伴问候、在场运行时、打字反应、背对、指令、主动播放、环境短句、自我表达）。
 * hooks 调用顺序与原 PetStage 内联完全一致。
 */
export function usePetStagePerformance(
  base: PetStageFoundation,
  work: PetStageWork,
  { t, showLine, showPerformanceLine, clearPerformanceLine }: PetStagePerformanceInput,
) {
  const {
    modelId, voiceState, relationshipLevel, mood, quiet, sleeping, inDnd,
    controllerRef, petSession, typingActiveRef, sleep, directiveReady,
    scriptReady, generated, runGeneration, scenePacks, propContent, stageRigs,
    linesEnabled, emotionEnabled,
  } = base;

  // M0: ActionExecutor 实例——绑定 controller + showLine（台词开关关闭时只执行动作）
  const executorRef = React.useRef<ActionExecutor | null>(null);
  React.useEffect(() => {
    executorRef.current = new ActionExecutor({
      controllerRef: controllerRef as unknown as React.MutableRefObject<ControllerLike | null>,
      showSubtitle: (key, ms) => {
        if (!linesEnabled) return;
        showLine(t(key as MessageKey), ms ?? 3200);
      },
    });
  }, [showLine, t, linesEnabled, controllerRef]);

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

  // v5.6：在场/舒适/首次互动运行时；working 由工作信号 + 主进程活动派生
  const { presenceState, typing, mousePulse, reportFirstTouch } = usePetStageRuntime({
    workState: work.workView.base,
    // 勿扰只压主动搭话与演出：打字/工作态是非语言反馈，用户在场时应保留
    canPlay: directiveReady && voiceState === 'idle' && !sleeping,
    quiet,
    isScriptPlaying: () => script.isPlaying(),
    controllerRef,
    session: petSession,
  });
  typingActiveRef.current = typing;
  const sleepWake = sleep.wake;
  React.useEffect(() => {
    if (typing) sleepWake();
  }, [typing, sleepWake]);
  // v5.7：打字反应——表情/Live2D 待机动作；连续输入满 60s 后低频说一句
  // v7.66：补充打字弹跳/轮换轻表情、鼠标活动脉冲与回到活跃轻问候
  const typingLineAtRef = React.useRef(0);
  const typingLineIndexRef = React.useRef(0);
  const returnLineAtRef = React.useRef(0);
  const returnLineIndexRef = React.useRef(0);
  usePetTypingReaction({
    typing,
    presenceState,
    mousePulse,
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
    onReturn: () => {
      if (!linesEnabled || inDnd || sleeping || voiceState !== 'idle') return;
      const now = Date.now();
      if (now - returnLineAtRef.current < PRESENCE_RETURN_COOLDOWN_MS) return;
      returnLineAtRef.current = now;
      const key = PRESENCE_RETURN_LINES[returnLineIndexRef.current % PRESENCE_RETURN_LINES.length]!;
      returnLineIndexRef.current += 1;
      showLine(t(key), 3400);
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
  const decisionWork = work.workView.base === 'disconnected' ? 'unknown' : work.workView.base === 'idle' || work.workView.base === 'success' || work.workView.base === 'error' ? 'idle' : 'busy';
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

  return {
    executorRef, script, generateScript, presenceState, typing, reportFirstTouch,
    faceAway, cancelDirectives, decisionWork, markActivity,
  };
}

export type PetStagePerformance = ReturnType<typeof usePetStagePerformance>;
