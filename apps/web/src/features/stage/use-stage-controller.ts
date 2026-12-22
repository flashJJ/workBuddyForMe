'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useToast } from '@/components/common/toast';
import type {
  StageCastMember,
  StageDirection,
  StageExpressionIntensity,
  StageMotionGroup,
  StageScenePayload,
  StageSlot,
  StageSlotPlacement,
} from '@wbfm/shared/schemas';
import type { ExpressionTag } from '@/features/avatar';
import { FrameWatchdog } from './frame-watchdog';
import { clampSceneZoom } from './stage-layout';
import { MOCK_CAST, MOCK_EXPRESSIONS, MOCK_SPEECH } from './mock-cast';
import { defaultScenePayload, slotRecord } from './stage-defaults';
import { applyStageDirection } from './apply-stage-direction';
import { useStageSpeechState } from './use-stage-speech-state';
import { useStageScreenshot } from './use-stage-screenshot';
import type { StagePowerMode } from './stage-toolbar';
import type { StageController, StageLine, StageMode, StageRunStatus } from './controller/stage-controller-types';

export type { StageController, StageLine, StageMode, StageRunStatus } from './controller/stage-controller-types';

const FOCUS_CYCLE: StageSlot[] = ['left', 'center', 'right'];
const CONTROLS_FADE_MS = 2600;


export function useStageController(mode: StageMode = 'mock'): StageController & {
  requestScreenshot: () => Promise<'saved' | 'canceled' | 'unsupported'>;
  handleEsc: () => 'defocused' | 'shown' | 'exited';
} {
  const { t } = useI18n();
  const toast = useToast();
  const [payload, setPayloadState] = React.useState<StageScenePayload>(() => defaultScenePayload());
  const [focus, setFocus] = React.useState<StageSlot | null>('center');
  const [cast, setCast] = React.useState<StageCastMember[]>(MOCK_CAST);
  const [expressions, setExpressions] = React.useState<Record<StageSlot, ExpressionTag>>(() =>
    slotRecord<ExpressionTag>('neutral'),
  );
  const [expressionIntensities, setExpressionIntensities] = React.useState<
    Record<StageSlot, StageExpressionIntensity>
  >(() => slotRecord<StageExpressionIntensity>(2));
  const [motions, setMotions] = React.useState<Record<StageSlot, StageMotionGroup>>(() =>
    slotRecord<StageMotionGroup>('idle'),
  );
  const { speech, speaker, clearSpeech, showSpeech, applySpeechDirection, setSpeech } = useStageSpeechState();
  const [lastLine, setLastLine] = React.useState<{ slot: StageSlot; text: string } | null>(null);
  const [runStatus, setRunStatus] = React.useState<StageRunStatus | null>(
    mode === 'run' ? 'connecting' : null,
  );
  const [powerMode, setPowerModeState] = React.useState<StagePowerMode>('live');
  const [uiHidden, setUiHidden] = React.useState(false);
  const [controlsVisible, setControlsVisible] = React.useState(true);
  const [autoDegraded, setAutoDegraded] = React.useState(false);
  const fadeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPokeRef = React.useRef(0);
  const controlsVisibleRef = React.useRef(true);
  controlsVisibleRef.current = controlsVisible;

  const focusRef = React.useRef(focus);
  focusRef.current = focus;
  const payloadRef = React.useRef(payload);
  payloadRef.current = payload;

  const pokeControls = React.useCallback(() => {
    const now = Date.now();
    if (controlsVisibleRef.current && now - lastPokeRef.current < 1000) return;
    lastPokeRef.current = now;
    controlsVisibleRef.current = true;
    setControlsVisible(true);
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = setTimeout(() => {
      controlsVisibleRef.current = false;
      setControlsVisible(false);
    }, CONTROLS_FADE_MS);
  }, []);

  React.useEffect(() => {
    // StrictMode cleanup 会清掉首个 timer；重新 setup 必须允许重建，不能被 1s 节流跳过。
    lastPokeRef.current = 0;
    pokeControls();
    return () => {
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
    };
  }, [pokeControls]);

  // 帧率看门狗：仅全 Live2D 档运行，触发一次自动降级
  React.useEffect(() => {
    if (powerMode !== 'live' || autoDegraded) return;
    const watchdog = new FrameWatchdog();
    watchdog.start((avg) => {
      setPowerModeState('portrait');
      setAutoDegraded(true);
      toast.info?.(`${t('stage.power.degraded')}（${avg.toFixed(1)}ms）`);
    });
    return () => watchdog.stop();
  }, [powerMode, autoDegraded, t, toast]);

  const setPayload = React.useCallback((p: StageScenePayload) => setPayloadState(p), []);
  const loadPayload = React.useCallback((p: StageScenePayload) => setPayloadState(p), []);

  /** v1.9 M2：消费 StageDirection（由 use-stage-run 经适配器喂入） */
  const applyDirection = React.useCallback(
    (d: StageDirection) => {
      applyStageDirection(
        {
          setCast,
          setFocus,
          setExpressions,
          setExpressionIntensities,
          setSpeech,
          setMotions,
          setLastLine,
        },
        d,
      );
      if (d.t === 'speech' || d.t === 'cast') applySpeechDirection(d);
    },
    [applySpeechDirection, setSpeech],
  );

  /** TTS 队列直接调用 showSpeech 时也必须更新舞台最近字幕（lastLine）。 */
  const showSpeechWithLine = React.useCallback((slot: StageSlot, text: string, ttlMs?: number) => {
    const speechId = showSpeech(slot, text, ttlMs);
    setLastLine({ slot, text });
    return speechId;
  }, [showSpeech]);

  const nextSpeaker = React.useCallback(() => {
    const current = focusRef.current;
    const idx = current ? FOCUS_CYCLE.indexOf(current) : -1;
    const next = FOCUS_CYCLE[(idx + 1) % FOCUS_CYCLE.length]!;
    setFocus(next);
    setExpressions((prev) => ({ ...prev, [next]: 'joy' }));
    setExpressionIntensities((prev) => ({ ...prev, [next]: 2 }));
  }, []);

  const sayLine = React.useCallback((target?: StageSlot): StageLine | null => {
    // 散焦后按钮不应静默失效：没有焦点时自动选回中槽再说
    const slot = target ?? focusRef.current ?? 'center';
    if (focusRef.current !== slot) setFocus(slot);
    const text = MOCK_SPEECH[slot];
    if (!text) return null;
    // 同一时刻只保留一位发言者，避免上一句的口型/台词挂住
    const speechId = showSpeech(slot, text);
    setLastLine({ slot, text });
    return { slot, text, speechId };
  }, [showSpeech]);

  const cycleExpression = React.useCallback(() => {
    const slot = focusRef.current ?? 'center';
    if (!focusRef.current) setFocus(slot);
    setExpressions((prev) => {
      const cur = prev[slot]!;
      const idx = MOCK_EXPRESSIONS.indexOf(cur as (typeof MOCK_EXPRESSIONS)[number]);
      const nextTag = MOCK_EXPRESSIONS[(idx + 1) % MOCK_EXPRESSIONS.length]!;
      return { ...prev, [slot]: nextTag };
    });
    setExpressionIntensities((prev) => ({ ...prev, [slot]: 2 }));
  }, []);

  const defocus = React.useCallback(() => setFocus(null), []);

  const setPowerMode = React.useCallback((mode: StagePowerMode) => {
    setPowerModeState(mode);
    if (mode === 'live') setAutoDegraded(false);
  }, []);

  const toggleUi = React.useCallback(() => {
    // 自动淡出不等于 H 手动隐藏：此时按 H 应直接显示，而不是先进入隐藏态。
    if (!controlsVisibleRef.current) {
      setUiHidden(false);
      pokeControls();
      return;
    }
    setUiHidden((v) => !v);
    pokeControls();
  }, [pokeControls]);

  const patchPlacement = React.useCallback((slot: StageSlot, placement: StageSlotPlacement) => {
    setPayloadState((prev) => ({
      ...prev,
      slots: { ...prev.slots, [slot]: placement },
    }));
  }, []);

  const zoomSceneBy = React.useCallback((delta: number) => {
    setPayloadState((prev) => ({ ...prev, sceneZoom: clampSceneZoom(prev.sceneZoom + delta) }));
  }, []);

  const setSceneZoom = React.useCallback((zoom: number) => {
    setPayloadState((prev) => ({ ...prev, sceneZoom: clampSceneZoom(zoom) }));
  }, []);

  const levelReader = React.useCallback(
    (slot: StageSlot) => () => {
      // 仅当前发言者给正弦口型，其余静默
      if (speaker !== slot || !speech[slot]) return 0;
      return Math.max(0.02, 0.25 + 0.22 * Math.sin(performance.now() / 180));
    },
    [speaker, speech],
  );

  const requestScreenshot = useStageScreenshot(setUiHidden);

  const handleEsc = React.useCallback((): 'defocused' | 'shown' | 'exited' => {
    if (focusRef.current) {
      setFocus(null);
      return 'defocused';
    }
    if (uiHidden) {
      setUiHidden(false);
      pokeControls();
      return 'shown';
    }
    return 'exited';
  }, [uiHidden, pokeControls]);

  return {
    mode, payload, setPayload, cast, focus,
    expressions, expressionIntensities, motions, speech, lastLine,
    runStatus,
    setRunStatus,
    applyDirection,
    speakingSlot: speaker,
    powerMode,
    autoDegraded,
    uiHidden, controlsVisible, nextSpeaker, sayLine, clearSpeech,
    showSpeech: showSpeechWithLine,
    cycleExpression,
    defocus,
    setPowerMode,
    toggleUi,
    patchPlacement, zoomSceneBy, setSceneZoom, levelReader, loadPayload,
    poke: pokeControls,
    requestScreenshot,
    handleEsc,
  };
}
