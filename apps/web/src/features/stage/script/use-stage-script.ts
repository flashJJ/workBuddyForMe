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
import { ScriptDirector, resolveSceneGuests, scenePlacements, type CueLogEntry, type CueSink } from '@/features/avatar';
import type { StageController } from '../use-stage-controller';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { useTheaterPreload } from '../theater/use-theater-preload';
import { useTheaterReadiness } from '../theater/use-theater-readiness';
import { actorSlot, actorSlotStrict, buildScriptCast } from './script-cast';
import { initialStagePositions, resolveMovePosition } from './script-position';
import {
  countSceneLines,
  mergeDegradedCue,
  resolveScriptMotion,
  type StageDegradedCue,
} from './script-motion';
import { useScriptProps } from '../props';
import { useStageSceneCues } from './cues/use-stage-scene-cues';
import { useStageScaleCues } from './cues/use-stage-scale-cues';
import type { ScriptSoundCue } from './script-bgm';
import { useStageDirector } from './director';
import type { StageScriptPlayer } from './stage-script-player';
import { useStageGuests } from './cues/use-stage-guests'; import { usePerformanceSession } from '../session/use-performance-session';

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
  // v6.13 M0：剧本 cue 只上报演出会话（观测），旧直写路径保留到 M2
  const sceneCues = useStageSceneCues(); const scaleCues = useStageScaleCues(); const session = usePerformanceSession(scene?.id);
  const guests = useStageGuests({ guests: cast.guests, applyScale: scaleCues.apply });
  const [playing, setPlaying] = React.useState(true);
  const [ended, setEnded] = React.useState(false);
  const [degradedCues, setDegradedCues] = React.useState<readonly StageDegradedCue[]>([]);
  const playingRef = React.useRef(true);
  const lineSeqRef = React.useRef(0); const soundSeqRef = React.useRef(0);
  const applyCameraCue = director.applyCameraCue;
  const total = React.useMemo(() => (scene ? countSceneLines(scene.beats.map((beat) => beat.cue)) : 0), [scene]);

  // 换场/重播：清状态并把 cast 交给舞台
  React.useEffect(() => {
    if (!enabled || !scene) return;
    setIndex(0);
    setCurrent(null);
    setMotionCues(emptyCues());
    setMotionKeys(emptyCues());
    sceneCues.clear();
    scaleCues.clear();
    // v6.12：客串从隐藏态起步（入场时再渐显），旧场景的排期归零
    guests.reset();
    clearProps();
    setSoundCue(null);
    setPositions(initialStagePositions(scene, cast));
    setPropLabel(null);
    setDegradedCues([]);
    setEnded(false);
    setPlaying(true);
    playingRef.current = true;
    lineSeqRef.current = 0;
    soundSeqRef.current = 0;
    controllerRef.current.applyDirection({ t: 'cast', members: cast.members });
  }, [enabled, scene, cast, runId, clearProps, sceneCues.clear, scaleCues.clear, guests.reset]);

  // 收场/收起舞台：剧本被外部卸载时也要把道具收回（end 回调之外的兜底）
  React.useEffect(() => {
    if (enabled && scene) return;
    clearProps();
    sceneCues.clear();
    scaleCues.clear();
  }, [enabled, scene, clearProps, sceneCues.clear, scaleCues.clear]);

  // 模型就绪后开演；单时钟推进 Director，暂停时 dt 归零
  React.useEffect(() => {
    if (!enabled || !scene || !readiness.ready) return;
    let disposed = false;
    let raf = 0;
    let last = performance.now();
    let sceneEnded = false;
    const sink: CueSink = {
      execute(entry: CueLogEntry, _random: () => number) {
        const controller = controllerRef.current;
        const cue = entry.cue;
        session.submitCue(entry, cast);
        const slot = actorSlotStrict(cast, (cue as { actor?: string }).actor);
        if (!slot) {
          // v6.12：未知 actor fail-closed，不再静默派给主角
          const actor = (cue as { actor?: string }).actor ?? 'unknown';
          setDegradedCues((prev) => mergeDegradedCue(prev, 'actor', actor));
          return;
        }
        const say = (text: string) => {
          controller.applyDirection({ t: 'focus', slot });
          controller.applyDirection({ t: 'speech', slot, text, seq: lineSeqRef.current });
          lineSeqRef.current += 1;
          setIndex(lineSeqRef.current);
          setCurrent({ slot, text });
        };
        if (cue.kind === 'line') {
          say(tRef.current(pickPetLine(cue.pool)));
          return;
        }
        if (cue.kind === 'speak') {
          const text = cue.text?.trim() || (cue.pool ? tRef.current(pickPetLine(cue.pool)) : '');
          if (text) say(text);
          return;
        }
        if (cue.kind === 'expression') {
          controller.applyDirection({ t: 'expression', slot, tag: cue.tag, intensity: 2 });
          return;
        }
        if (cue.kind === 'scale') {
          // v6.11：舞台走布局缩放；actor 缺省用主角，场景结束按 returnOnEnd 回落
          scaleCues.apply(slot, cue.to, {
            durationMs: cue.durationMs,
            ease: cue.ease,
            returnOnEnd: cue.returnOnEnd,
          });
          return;
        }
        const motion = resolveScriptMotion(cue);
        if (motion.cue) {
          const resolved = motion.cue;
          setMotionCues((prev) => ({ ...prev, [slot]: resolved }));
          setMotionKeys((prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }));
        } else if (motion.degraded) {
          const { degraded, degradedKind } = motion;
          setDegradedCues((prev) => mergeDegradedCue(prev, degradedKind ?? 'motion', degraded));
        }
        if (cue.kind === 'move') {
          setPositions((prev) => {
            const next = resolveMovePosition(cue, cast, prev, slot);
            return next ? { ...prev, [slot]: next } : prev;
          });
        }
        if (cue.kind === 'camera') {
          // v6.2 M1：镜头目标按槽位记录，舞台据此只给目标席特写
          const target = cue.target ? actorSlotStrict(cast, cue.target) : null;
          if (cue.target && !target) {
            setDegradedCues((prev) => mergeDegradedCue(prev, 'actor', cue.target!));
            return;
          }
          applyCameraCue(cue.preset, target);
          if (target) controller.applyDirection({ t: 'focus', slot: target });
        }
        if (cue.kind === 'sound') {
          // v6.1 L5：BGM 交给 ScriptStageLayer 的 useScriptBgm 播放
          soundSeqRef.current += 1;
          setSoundCue({
            id: cue.sound,
            volume: cue.volume ?? 0.3,
            key: soundSeqRef.current,
          });
          return;
        }
        if (cue.kind === 'prop') {
          setPropLabel(`${cue.action}:${cue.prop}`);
          // v6.2 M3：座位手持 cue + 舞台共享计划一起推进
          applyPropCue(cue, cast);
        }
        if (cue.kind === 'scene') {
          // v6.10：场景组按 actor 下发到对应席位；未登记场景组进降级清单
          const target = actorSlotStrict(cast, cue.actor);
          if (!target) {
            setDegradedCues((prev) => mergeDegradedCue(prev, 'actor', cue.actor ?? 'unknown'));
            return;
          }
          if (!scenePlacements(cue.scene, 'stage')) {
            setDegradedCues((prev) => mergeDegradedCue(prev, 'scene', cue.scene));
            return;
          }
          if (cue.action === 'show') sceneCues.show(target, cue.scene);
          else sceneCues.hide(target);
        }
      },
      end() {
        setEnded(true);
        sceneEnded = true;
        // v6.3：收场把道具收回，避免下一场/下一轮重播时残留
        clearProps();
        sceneCues.clear(); session.end();
        // v6.12：客串退场（渐隐 + 缩回入场尺寸）
        guests.end();
        scaleCues.end();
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
  }, [enabled, scene, cast, readiness.ready, runId, applyCameraCue, applyPropCue, clearProps, sceneCues.clear, sceneCues.show, sceneCues.hide, scaleCues.apply, scaleCues.end, guests.tick, guests.end]);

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
    restart,
    toggle,
  };
}
