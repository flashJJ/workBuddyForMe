'use client';

import * as React from 'react';
import {
  pickPetLine,
  type Scene,
  type StageLightingPreset,
  type StagePreferences,
  type StageSlot,
  type StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import { ScriptDirector, scenePlacements, type CueLogEntry, type CueSink } from '@/features/avatar';
import type { StageController } from '../use-stage-controller';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { useTheaterPreload } from '../theater/use-theater-preload';
import { useTheaterReadiness } from '../theater/use-theater-readiness';
import { actorSlot, buildScriptCast, type ScriptCast } from './script-cast';
import { initialStagePositions, resolveMovePosition } from './script-position';
import {
  countSceneLines,
  mergeDegradedCue,
  resolveScriptMotion,
  type StageDegradedCue,
} from './script-motion';
import { useScriptProps, type StagePropPlanItem } from '../props';
import type { StagePropCue, StageSceneCue } from './script-prop';
import { useStageSceneCues } from './use-stage-scene-cues';
import type { ScriptSoundCue } from './script-bgm';
import { useStageDirector, type StageDirectorState } from './director';

export interface StageScriptPlayer {
  scene: Scene | null;
  cast: ScriptCast;
  index: number;
  total: number;
  current: { slot: StageSlot; text: string } | null;
  motionCues: Partial<Record<StageSlot, StageMotionCue>>;
  motionKeys: Partial<Record<StageSlot, number>>;
  /** v6.1 L1：每个槽最近一次道具指令（仅 VRM 执行） */
  propCues: Partial<Record<StageSlot, StagePropCue>>;
  propKeys: Partial<Record<StageSlot, number>>;
  /** v6.10：每个槽最近一次场景组指令（scene cue；null = 收起） */
  sceneCues: Partial<Record<StageSlot, StageSceneCue>>;
  /** v6.2 M3：舞台共享道具（桌/落点件单实例渲染） */
  stageProps: readonly StagePropPlanItem[];
  /** v6.1 L5：剧本 BGM 事件（sound cue） */
  soundCue: ScriptSoundCue | null;
  positions: Partial<Record<StageSlot, StageSlotPlacement>>;
  propLabel: string | null;
  lighting: StageLightingPreset;
  /** v6.1 L5：镜头/灯光声明值与 dev 覆盖 */
  director: StageDirectorState;
  playing: boolean;
  ended: boolean;
  /** 降级总数（degradedCues 的 count 之和） */
  degraded: number;
  /** 可读降级清单：按 kind + id 去重计数，保持出现顺序 */
  degradedCues: readonly StageDegradedCue[];
  ready: boolean;
  readyCount: number;
  readyTotal: number;
  markActorReady: (slot: StageSlot) => void;
  restart: () => void;
  toggle: () => void;
}

function emptyCues<T>(): Partial<Record<StageSlot, T>> {
  return {};
}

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
  const cast = React.useMemo(() => buildScriptCast(scene?.cast), [scene]);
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
  const props = useScriptProps();
  const applyPropCue = props.apply;
  /** v6.3：换场/重播/收场都走 clear，把手持件与共享道具一起收掉 */
  const clearProps = props.clear;
  const [soundCue, setSoundCue] = React.useState<ScriptSoundCue | null>(null);
  const [positions, setPositions] = React.useState<Partial<Record<StageSlot, StageSlotPlacement>>>({});
  const [propLabel, setPropLabel] = React.useState<string | null>(null);
  const sceneCues = useStageSceneCues();
  const [playing, setPlaying] = React.useState(true);
  const [ended, setEnded] = React.useState(false);
  const [degradedCues, setDegradedCues] = React.useState<readonly StageDegradedCue[]>([]);
  const playingRef = React.useRef(true);
  const lineSeqRef = React.useRef(0);
  const soundSeqRef = React.useRef(0);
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
  }, [enabled, scene, cast, runId, clearProps, sceneCues.clear]);

  // 收场/收起舞台：剧本被外部卸载时也要把道具收回（end 回调之外的兜底）
  React.useEffect(() => {
    if (enabled && scene) return;
    clearProps();
    sceneCues.clear();
  }, [enabled, scene, clearProps, sceneCues.clear]);

  // 模型就绪后开演；单时钟推进 Director，暂停时 dt 归零
  React.useEffect(() => {
    if (!enabled || !scene || !readiness.ready) return;
    let disposed = false;
    let raf = 0;
    let last = performance.now();
    const sink: CueSink = {
      execute(entry: CueLogEntry, _random: () => number) {
        const controller = controllerRef.current;
        const cue = entry.cue;
        const slot = actorSlot(cast, (cue as { actor?: string }).actor);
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
          applyCameraCue(cue.preset, cue.target ? actorSlot(cast, cue.target) : null);
          if (cue.target) {
            controller.applyDirection({ t: 'focus', slot: actorSlot(cast, cue.target) });
          }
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
          const slot = actorSlot(cast, cue.actor);
          if (!scenePlacements(cue.scene, 'stage')) {
            setDegradedCues((prev) => mergeDegradedCue(prev, 'scene', cue.scene));
            return;
          }
          if (cue.action === 'show') sceneCues.show(slot, cue.scene);
          else sceneCues.hide(slot);
        }
      },
      end() {
        setEnded(true);
        // v6.3：收场把道具收回，避免下一场/下一轮重播时残留
        clearProps();
        sceneCues.clear();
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
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      scriptDirector.dispose();
    };
  }, [enabled, scene, cast, readiness.ready, runId, applyCameraCue, applyPropCue, clearProps, sceneCues.clear, sceneCues.show, sceneCues.hide]);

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
