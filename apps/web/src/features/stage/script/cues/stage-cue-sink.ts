import type * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type {
  SceneAct,
  SessionIntent,
  StageSlot,
  StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { pickPetLine } from '@wbfm/shared/schemas';
import type { CueLogEntry, CueSink } from '@/features/avatar';
import type { StageController } from '../../use-stage-controller';
import { cueToIntents, type SessionSubmitResult } from '../../session';
import { actorSlotStrict, type ScriptCast } from '../script-cast';
import { resolveMovePosition } from '../script-position';
import {
  degradedKindForActor,
  mergeDegradedCue,
  mergeDegradedReason,
  type StageDegradedCue,
} from '../script-motion';
import { applyStageAct } from './stage-act';

/**
 * v6.16 M1：舞台 cue sink（从 use-stage-script 拆出守行数门禁）。
 *
 * 台词/表情/走位直写展示状态；其余通道只提交会话意图；
 * 进入新幕时由 applyStageAct 统一清场、换景与更新在场客串。
 */
export interface StageCueSinkSession {
  submit: (intent: SessionIntent) => SessionSubmitResult;
  end: (trigger?: 'exit' | 'interrupt' | 'act') => void;
  enterAct: (act: string | null) => void;
}

/** 无显式 ms 的台词按字数估算口型留存，避免剧本只发一次 speech 后一直播放正弦口型 */
export function speechHoldMs(text: string, explicit?: number): number {
  if (explicit && explicit > 0) return Math.min(120_000, explicit);
  const chars = Array.from(text).length;
  return Math.min(12_000, Math.max(3_600, 2_400 + chars * 170));
}

export interface StageCueSinkArgs {
  cast: ScriptCast;
  session: StageCueSinkSession;
  guests: { enterAct: (guestIds: readonly string[]) => void };
  controllerRef: React.MutableRefObject<StageController>;
  tRef: React.MutableRefObject<(key: MessageKey) => string>;
  lineSeqRef: React.MutableRefObject<number>;
  setIndex: (value: number) => void;
  setCurrent: (value: { slot: StageSlot; text: string } | null) => void;
  setPositions: React.Dispatch<
    React.SetStateAction<Partial<Record<StageSlot, StageSlotPlacement>>>
  >;
  setDegradedCues: React.Dispatch<React.SetStateAction<readonly StageDegradedCue[]>>;
  setEnded: (value: boolean) => void;
  /** 通知场景已结束（用于客串 tick 强制退场） */
  onSceneEnd: () => void;
  /** v6.17：镜头对准道具时解析当前持有/渲染席位 */
  propSlot?: (prop: string) => StageSlot | null;
}

export function createStageCueSink(args: StageCueSinkArgs): CueSink {
  const { cast, session, guests } = args;
  return {
    execute(entry: CueLogEntry) {
      const controller = args.controllerRef.current;
      const cue = entry.cue;
      const at = Math.round(entry.at);
      const actor = (cue as { actor?: string }).actor;
      if (cue.kind === 'line' || cue.kind === 'speak' || cue.kind === 'expression') {
        const slot = actorSlotStrict(cast, actor);
        if (!slot) {
          args.setDegradedCues((prev) =>
            mergeDegradedCue(prev, degradedKindForActor(actor), actor ?? 'unknown'),
          );
          return;
        }
        if (cue.kind === 'expression') {
          controller.applyDirection({ t: 'expression', slot, tag: cue.tag, intensity: 2 });
          return;
        }
        const text = cue.kind === 'line'
          ? args.tRef.current(pickPetLine(cue.pool))
          : cue.text?.trim() || (cue.pool ? args.tRef.current(pickPetLine(cue.pool)) : '');
        if (!text) return;
        controller.applyDirection({ t: 'focus', slot });
        const explicitMs = cue.kind === 'line' ? cue.ms : undefined;
        controller.applyDirection({
          t: 'speech', slot, text, seq: args.lineSeqRef.current,
          ttlMs: speechHoldMs(text, explicitMs),
        });
        args.lineSeqRef.current += 1;
        args.setIndex(args.lineSeqRef.current);
        args.setCurrent({ slot, text });
        return;
      }
      if (cue.kind === 'move') {
        const slot = actorSlotStrict(cast, actor);
        if (!slot) {
          args.setDegradedCues((prev) =>
            mergeDegradedCue(prev, degradedKindForActor(actor), actor ?? 'unknown'),
          );
          return;
        }
        args.setPositions((prev) => {
          const next = resolveMovePosition(cue, cast, prev, slot);
          return next ? { ...prev, [slot]: next } : prev;
        });
        return;
      }
      // 其余通道（body/scene/prop/scale/camera/audio）只提交意图，由会话回调 writer 执行
      for (const intent of cueToIntents(cue, cast, at, 'script', { propSlot: args.propSlot })) {
        const decision = session.submit(intent);
        const entry = decision.entry;
        if (entry?.kind === 'degraded') {
          args.setDegradedCues((prev) => mergeDegradedReason(prev, entry.reason));
        }
      }
    },
    end() {
      args.setEnded(true);
      args.onSceneEnd();
      // v6.13 M2：收场由会话统一清理（道具/场景组/缩放/客串/动作）
      session.end();
    },
    act(act: SceneAct) {
      applyStageAct({ act, cast, session, enterGuests: guests.enterAct });
    },
  };
}
