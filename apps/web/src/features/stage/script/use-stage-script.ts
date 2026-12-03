'use client';

import * as React from 'react';
import {
  pickPetLine,
  type Scene,
  type StagePreferences,
  type StageSlot,
  type StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import { ScriptDirector, resolveSceneGuests, type CueLogEntry, type CueSink } from '@/features/avatar';
import type { StageController } from '../use-stage-controller';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { useTheaterPreload } from '../theater/use-theater-preload';
import { useTheaterReadiness } from '../theater/use-theater-readiness';
import { actorSlotStrict, buildScriptCast } from './script-cast';
import { initialStagePositions, resolveMovePosition } from './script-position';
import {
  countSceneLines,
  degradedKindForActor,
  mergeDegradedCue,
  mergeDegradedReason,
  type StageDegradedCue,
} from './script-motion';
import { useScriptProps } from '../props';
import { useStageSceneCues } from './cues/use-stage-scene-cues';
import { useStageScaleCues } from './cues/use-stage-scale-cues';
import type { ScriptSoundCue } from './script-bgm';
import { useStageDirector } from './director';
import type { StageScriptPlayer } from './stage-script-player';
import { useStageGuests } from './cues/use-stage-guests';
import { useStageSessionWriters } from './cues/use-stage-session-writers';
import { castProblemsToIntents, cueToIntents, usePerformanceSession } from '../session';

export type { StageScriptPlayer } from './stage-script-player';

function emptyCues<T>(): Partial<Record<StageSlot, T>> { return {}; }

export function useStageScript(args: {
  enabled: boolean;
  scene: Scene | null;
  controller: StageController;
  /** v6.2 M4：观众侧舞台偏好（剧本 cue 仍优先） */
  preferences?: StagePreferences | null;
}): StageScriptPlayer {
  const { enabled, scene, preferences } = args;
  const { t } = useI18n();
  const controllerRef = React.useRef(args.controller);
  controllerRef.current = args.controller;
  const tRef = React.useRef(t);
  tRef.current = t;

  // v6.2 M4：衣橱贴图按席位下发（不替换模型），这里只保留镜头/灯光偏好
  // v6.12：客串模型随 cast 一起预载/预热，入场只做隐显不做二次加载
  const cast = React.useMemo(() => buildScriptCast(scene?.cast, resolveSceneGuests(scene?.guests).guests), [scene]);
  const readiness = useTheaterReadiness(cast.members, enabled && Boolean(scene));
  useTheaterPreload(cast.members, enabled && Boolean(scene));

  const [runId, setRunId] = React.useState(0);
  const director = useStageDirector({
    enabled,
    scene,
    resetKey: runId,
    zoom: args.controller.payload.sceneZoom,
    applyZoom: args.controller.setSceneZoom,
    preferredCamera: preferences?.camera ?? null,
    preferredLighting: preferences?.lighting ?? null,
  });
  const [index, setIndex] = React.useState(0);
  const [current, setCurrent] = React.useState<{ slot: StageSlot; text: string } | null>(null);
  const [motionCues, setMotionCues] = React.useState<Partial<Record<StageSlot, StageMotionCue>>>({});
  const [motionKeys, setMotionKeys] = React.useState<Partial<Record<StageSlot, number>>>({});
  const props = useScriptProps(); const applyPropCue = props.apply;
  /** v6.3：换场/重播/收场都走 clear，把手持件与共享道具一起收掉 */
  const clearProps = props.clear;
  const [soundCue, setSoundCue] = React.useState<ScriptSoundCue | null>(null);
  const [positions, setPositions] = React.useState<Partial<Record<StageSlot, StageSlotPlacement>>>({}); const [propLabel, setPropLabel] = React.useState<string | null>(null);
  const lineSeqRef = React.useRef(0); const soundSeqRef = React.useRef(0);
  const sceneCues = useStageSceneCues(); const scaleCues = useStageScaleCues();
  const guests = useStageGuests({ guests: cast.guests, applyScale: scaleCues.apply });
  const applyCameraCue = director.applyCameraCue;
  // v6.13 M2：剧本只提交意图；四类写入由会话裁决后回调 writer 执行
  const writers = useStageSessionWriters({
    applyMotion: React.useCallback((slot: StageSlot, cue: StageMotionCue) => {
      setMotionCues((prev) => ({ ...prev, [slot]: cue }));
      setMotionKeys((prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }));
    }, []),
    applyScene: React.useCallback((slot: StageSlot, sceneId: string | null) => {
      if (sceneId) sceneCues.show(slot, sceneId);
      else sceneCues.hide(slot);
    }, [sceneCues.show, sceneCues.hide]),
    applyProp: React.useCallback((cue, castArg, label) => {
      setPropLabel(label);
      applyPropCue(cue, castArg);
    }, [applyPropCue]),
    applyScale: scaleCues.apply,
    applyCamera: React.useCallback((preset, target) => {
      applyCameraCue(preset, target);
      if (target) controllerRef.current.applyDirection({ t: 'focus', slot: target });
    }, [applyCameraCue]),
    applyAudio: React.useCallback((sound: string, volume?: number) => {
      soundSeqRef.current += 1;
      setSoundCue({ id: sound, volume: volume ?? 0.3, key: soundSeqRef.current });
    }, []),
    clearBody: React.useCallback(() => { setMotionCues(emptyCues()); setMotionKeys(emptyCues()); }, []),
    targets: {
      props: { clear: clearProps },
      scenes: { clear: sceneCues.clear },
      scales: { end: scaleCues.end, clear: scaleCues.clear },
      guests: { end: guests.end, reset: guests.reset },
    },
  });
  const session = usePerformanceSession(scene?.id, writers);
  const [playing, setPlaying] = React.useState(true);
  const [ended, setEnded] = React.useState(false);
  const [degradedCues, setDegradedCues] = React.useState<readonly StageDegradedCue[]>([]);
  const playingRef = React.useRef(true);
  const total = React.useMemo(() => (scene ? countSceneLines(scene.beats.map((beat) => beat.cue)) : 0), [scene]);

  // 换场/重播：会话统一清理（道具/场景组/缩放/客串/动作），本地状态归零
  React.useEffect(() => {
    if (!enabled || !scene) return;
    session.restart();
    setIndex(0);
    setCurrent(null);
    setPositions(initialStagePositions(scene, cast));
    setPropLabel(null);
    setDegradedCues([]);
    for (const intent of castProblemsToIntents(cast.problems)) session.submit(intent);
    for (const problem of cast.problems) setDegradedCues((prev) => mergeDegradedReason(prev, problem));
    setEnded(false);
    setPlaying(true);
    playingRef.current = true;
    lineSeqRef.current = 0;
    soundSeqRef.current = 0;
    controllerRef.current.applyDirection({ t: 'cast', members: cast.members });
  }, [enabled, scene, cast, runId, session]);

  // 收场/收起舞台：剧本被外部卸载时按「打断」清理（end 回调之外的兜底）
  React.useEffect(() => {
    if (enabled && scene) return;
    session.end('interrupt');
  }, [enabled, scene, session]);

  // v6.13 M2：客串模型加载失败 → 记 degraded(guest)，席位保留（台词画外音），模型不渲染
  const failedSlotsKey = readiness.failedSlots.join('|');
  React.useEffect(() => {
    const failed = failedSlotsKey
      ? cast.guests.filter((guest) => failedSlotsKey.split('|').includes(guest.slot))
      : [];
    if (failed.length === 0) return;
    controllerRef.current.applyDirection({
      t: 'cast',
      members: cast.members.filter((member) => !failed.some((guest) => guest.slot === member.slot)),
    });
    for (const guest of failed) {
      session.submit({
        id: `guest-failed:${guest.id}`,
        owner: 'script',
        channel: 'cast',
        key: 'cast',
        at: 0,
        degraded: { reason: `guest:${guest.id}` },
      });
      setDegradedCues((prev) => mergeDegradedCue(prev, 'guest', guest.id));
    }
  }, [failedSlotsKey, cast, session]);

  // 模型就绪后开演；单时钟推进 Director，暂停时 dt 归零
  React.useEffect(() => {
    if (!enabled || !scene || !readiness.ready) return;
    let disposed = false;
    let raf = 0;
    let last = performance.now();
    let sceneEnded = false;
    const sink: CueSink = {
      execute(entry: CueLogEntry) {
        const controller = controllerRef.current;
        const cue = entry.cue;
        const at = Math.round(entry.at);
        const actor = (cue as { actor?: string }).actor;
        if (cue.kind === 'line' || cue.kind === 'speak' || cue.kind === 'expression') {
          const slot = actorSlotStrict(cast, actor);
          if (!slot) {
            // v6.12：未知 actor fail-closed，不再静默派给主角
            setDegradedCues((prev) => mergeDegradedCue(prev, degradedKindForActor(actor), actor ?? 'unknown'));
            return;
          }
          if (cue.kind === 'expression') {
            controller.applyDirection({ t: 'expression', slot, tag: cue.tag, intensity: 2 });
            return;
          }
          const text = cue.kind === 'line'
            ? tRef.current(pickPetLine(cue.pool))
            : cue.text?.trim() || (cue.pool ? tRef.current(pickPetLine(cue.pool)) : '');
          if (!text) return;
          controller.applyDirection({ t: 'focus', slot });
          controller.applyDirection({ t: 'speech', slot, text, seq: lineSeqRef.current });
          lineSeqRef.current += 1;
          setIndex(lineSeqRef.current);
          setCurrent({ slot, text });
          return;
        }
        if (cue.kind === 'move') {
          const slot = actorSlotStrict(cast, actor);
          if (!slot) {
            setDegradedCues((prev) => mergeDegradedCue(prev, degradedKindForActor(actor), actor ?? 'unknown'));
            return;
          }
          setPositions((prev) => {
            const next = resolveMovePosition(cue, cast, prev, slot);
            return next ? { ...prev, [slot]: next } : prev;
          });
          return;
        }
        // 其余通道（body/scene/prop/scale/camera/audio）只提交意图，由会话回调 writer 执行
        for (const intent of cueToIntents(cue, cast, at)) {
          const decision = session.submit(intent);
          const entry = decision.entry;
          if (entry?.kind === 'degraded') setDegradedCues((prev) => mergeDegradedReason(prev, entry.reason));
        }
      },
      end() {
        setEnded(true);
        sceneEnded = true;
        // v6.13 M2：收场由会话统一清理（道具/场景组/缩放/客串/动作）
        session.end();
      },
    };
    const scriptDirector = new ScriptDirector({ scenes: [scene], sink, seed: 7, allowSound: true });
    scriptDirector.play(scene.id, {
      hour: new Date().getHours(),
      relationshipLevel: 'partner',
      mood: 'normal',
      emotionEnabled: true,
      linesEnabled: true,
      doNotDisturb: { enabled: false, startHour: 23, endHour: 6 },
      busy: false,
      sleeping: false,
      faceAway: false,
      random: Math.random,
    });
    const loop = (now: number) => {
      if (disposed) return;
      const dt = playingRef.current ? now - last : 0;
      last = now;
      scriptDirector.update(dt);
      // v6.12：客串排期只在 active 翻转时写入，避免每帧 setState
      guests.tick(dt, sceneEnded);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      scriptDirector.dispose();
    };
  }, [enabled, scene, cast, readiness.ready, runId, session, guests.tick]);

  const restart = React.useCallback(() => setRunId((value) => value + 1), []);
  const toggle = React.useCallback(() => {
    setPlaying((value) => {
      playingRef.current = !value;
      return !value;
    });
  }, []);

  return {
    scene,
    cast,
    index,
    total,
    current,
    motionCues,
    motionKeys,
    propCues: props.cues,
    propKeys: props.keys,
    sceneCues: sceneCues.cues,
    scales: scaleCues.scales,
    stageProps: props.stage,
    soundCue,
    positions,
    propLabel,
    lighting: director.effectiveLighting,
    director,
    playing,
    ended,
    degraded: degradedCues.reduce((sum, item) => sum + item.count, 0),
    degradedCues,
    ready: readiness.ready,
    readyCount: readiness.readyCount,
    readyTotal: readiness.total,
    markActorReady: readiness.markReady,
    markActorFailed: readiness.markFailed,
    failedActors: readiness.failedSlots,
    restart,
    toggle,
  };
}
