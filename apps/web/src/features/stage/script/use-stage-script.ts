'use client';

import * as React from 'react';
import {
  pickPetLine,
  resolveSceneLighting,
  type Cue,
  type Scene,
  type StageCastMember,
  type StageLightingPreset,
  type StageSlot,
  type StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import { ScriptDirector, type CueLogEntry, type CueSink } from '@/features/avatar';
import type { StageController } from '../use-stage-controller';
import { DEFAULT_SLOT_PLACEMENTS } from '../stage-layout';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { useTheaterPreload } from '../theater/use-theater-preload';
import { useTheaterReadiness } from '../theater/use-theater-readiness';
import { actorSlot, buildScriptCast, type ScriptCast } from './script-cast';
import { resolveScriptMotion } from './script-motion';

const CAMERA_ZOOM: Readonly<Record<string, number>> = {
  wide: 1,
  medium: 1.12,
  close: 1.28,
  'over-shoulder': 1.16,
  follow: 1.2,
};

export interface StageScriptPlayer {
  scene: Scene | null;
  cast: ScriptCast;
  index: number;
  total: number;
  current: { slot: StageSlot; text: string } | null;
  motionCues: Partial<Record<StageSlot, StageMotionCue>>;
  motionKeys: Partial<Record<StageSlot, number>>;
  positions: Partial<Record<StageSlot, StageSlotPlacement>>;
  propLabel: string | null;
  lighting: StageLightingPreset;
  playing: boolean;
  ended: boolean;
  degraded: number;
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

function countLines(cues: readonly Cue[]): number {
  let total = 0;
  for (const cue of cues) {
    if (cue.kind === 'line' || cue.kind === 'speak') total += 1;
    if (cue.kind === 'branch') {
      total += countLines(cue.then);
      total += countLines(cue.else ?? []);
    }
  }
  return total;
}

function slotFromString(value: string): StageSlot {
  return value === 'left' || value === 'center' || value === 'right' || value === 'farRight'
    ? value
    : 'center';
}

function clamp01(value: number): number {
  return Math.min(0.92, Math.max(0.08, value));
}

/** move cue → 舞台比例站位（不消费 facing；舞台朝向由布局自动计算） */
function positionForMove(
  cue: Extract<Cue, { kind: 'move' }>,
  cast: ScriptCast,
  positions: Partial<Record<StageSlot, StageSlotPlacement>>,
): StageSlotPlacement | null {
  if (!cue.to) return null;
  if ('slot' in cue.to) {
    return DEFAULT_SLOT_PLACEMENTS[slotFromString(cue.to.slot)] ?? null;
  }
  if ('near' in cue.to) {
    const target = actorSlot(cast, cue.to.near);
    const base = positions[target] ?? DEFAULT_SLOT_PLACEMENTS[target];
    return { x: clamp01(base.x + (base.x < 0.5 ? 0.08 : -0.08)), y: base.y, scale: base.scale };
  }
  return { x: clamp01(0.5 + cue.to.x / 10), y: clamp01(0.66 + cue.to.z * 0.02), scale: 0.95 };
}

export function useStageScript(args: {
  enabled: boolean;
  scene: Scene | null;
  controller: StageController;
}): StageScriptPlayer {
  const { enabled, scene } = args;
  const { t } = useI18n();
  const controllerRef = React.useRef(args.controller);
  controllerRef.current = args.controller;
  const tRef = React.useRef(t);
  tRef.current = t;

  const cast = React.useMemo(() => buildScriptCast(scene?.cast), [scene]);
  const readiness = useTheaterReadiness(cast.members, enabled && Boolean(scene));
  useTheaterPreload(cast.members, enabled && Boolean(scene));

  const [runId, setRunId] = React.useState(0);
  const [index, setIndex] = React.useState(0);
  const [current, setCurrent] = React.useState<{ slot: StageSlot; text: string } | null>(null);
  const [motionCues, setMotionCues] = React.useState<Partial<Record<StageSlot, StageMotionCue>>>({});
  const [motionKeys, setMotionKeys] = React.useState<Partial<Record<StageSlot, number>>>({});
  const [positions, setPositions] = React.useState<Partial<Record<StageSlot, StageSlotPlacement>>>({});
  const [propLabel, setPropLabel] = React.useState<string | null>(null);
  const [lighting, setLighting] = React.useState<StageLightingPreset>('warm');
  const [playing, setPlaying] = React.useState(true);
  const [ended, setEnded] = React.useState(false);
  const [degraded, setDegraded] = React.useState(0);
  const playingRef = React.useRef(true);
  const lineSeqRef = React.useRef(0);
  const total = React.useMemo(
    () => (scene ? countLines(scene.beats.map((beat) => beat.cue)) : 0),
    [scene],
  );

  // 换场/重播：清状态并把 cast 交给舞台
  React.useEffect(() => {
    if (!enabled || !scene) return;
    setIndex(0);
    setCurrent(null);
    setMotionCues(emptyCues());
    setMotionKeys(emptyCues());
    setPositions({});
    setPropLabel(null);
    setDegraded(0);
    setEnded(false);
    setPlaying(true);
    playingRef.current = true;
    lineSeqRef.current = 0;
    setLighting(resolveSceneLighting(scene.showType ?? 'dialogue', scene.stage?.lighting));
    controllerRef.current.applyDirection({ t: 'cast', members: cast.members });
  }, [enabled, scene, cast, runId]);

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
        if (cue.kind === 'line') {
          const text = tRef.current(pickPetLine(cue.pool));
          controller.applyDirection({ t: 'focus', slot });
          controller.applyDirection({ t: 'speech', slot, text, seq: lineSeqRef.current });
          lineSeqRef.current += 1;
          setIndex(lineSeqRef.current);
          setCurrent({ slot, text });
          return;
        }
        if (cue.kind === 'speak') {
          const text =
            cue.text?.trim() || (cue.pool ? tRef.current(pickPetLine(cue.pool)) : '');
          if (!text) return;
          controller.applyDirection({ t: 'focus', slot });
          controller.applyDirection({ t: 'speech', slot, text, seq: lineSeqRef.current });
          lineSeqRef.current += 1;
          setIndex(lineSeqRef.current);
          setCurrent({ slot, text });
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
          setDegraded((value) => value + 1);
        }
        if (cue.kind === 'move') {
          setPositions((prev) => {
            const next = positionForMove(cue, cast, prev);
            return next ? { ...prev, [slot]: next } : prev;
          });
        }
        if (cue.kind === 'camera') {
          controller.setSceneZoom(CAMERA_ZOOM[cue.preset] ?? 1);
          if (cue.target) {
            controller.applyDirection({ t: 'focus', slot: actorSlot(cast, cue.target) });
          }
        }
        if (cue.kind === 'prop') {
          setPropLabel(`${cue.action}:${cue.prop}`);
        }
      },
      end() {
        setEnded(true);
      },
    };
    const director = new ScriptDirector({ scenes: [scene], sink, seed: 7 });
    director.play(scene.id, {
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
      director.update(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      director.dispose();
    };
  }, [enabled, scene, cast, readiness.ready, runId]);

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
    positions,
    propLabel,
    lighting,
    playing,
    ended,
    degraded,
    ready: readiness.ready,
    readyCount: readiness.readyCount,
    readyTotal: readiness.total,
    markActorReady: readiness.markReady,
    restart,
    toggle,
  };
}
