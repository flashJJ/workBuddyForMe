import type * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type {
  IntentEnvelope,
  SceneAct,
  SessionIntent,
  StageSlot,
  StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { pickPetLine, speechFallbackTtlMs } from '@wbfm/shared/schemas';
import {
  CueDeliveryLog,
  summarizeCueDecisions,
  type CueLogEntry,
  type CueSink,
} from '@/features/avatar';
import type { StageController } from '../../stage-runtime/use-stage-controller';
import { cueToIntents, type SessionSubmitResult } from '../../session';
import { actorSlotStrict, type ScriptCast } from '../script-cast';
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
 * 所有可映射通道只提交会话意图，accepted 后才由 writer 产生副作用；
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
  return speechFallbackTtlMs(text);
}

export interface StageCueSinkArgs {
  cast: ScriptCast;
  session: StageCueSinkSession;
  enterGuests: (guestIds: readonly string[]) => void;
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
  /** U2-1：由 useStageScript 注入，供 __stageDebug 只读查看。 */
  deliveryLog?: CueDeliveryLog;
}

export function createStageCueSink(args: StageCueSinkArgs): CueSink {
  const { cast, session } = args;
  return {
    execute(entry: CueLogEntry, _random: () => number, envelope?: IntentEnvelope) {
      const cue = entry.cue;
      const at = Math.round(entry.at);
      const actor = (cue as { actor?: string }).actor;
      let speech: import('../../session').SubtitleIntentPayload | undefined;
      if (cue.kind === 'line' || cue.kind === 'speak') {
        const text = cue.kind === 'line'
          ? args.tRef.current(pickPetLine(cue.pool))
          : cue.text?.trim() || (cue.pool ? args.tRef.current(pickPetLine(cue.pool)) : '');
        const explicitMs = cue.kind === 'line' ? cue.ms : undefined;
        if (text) {
          speech = {
            slot: actorSlotStrict(cast, actor)!, text, seq: args.lineSeqRef.current,
            ttlMs: speechHoldMs(text, explicitMs), focus: true,
          };
        }
      }
      const intents = cueToIntents(cue, cast, at, 'script', {
        propSlot: args.propSlot,
        intentId: envelope?.intent.intentId,
        speech,
      });
      if (intents.length === 0) {
        if (cue.kind === 'line' || cue.kind === 'speak' || cue.kind === 'expression' || cue.kind === 'move') {
          if (!actorSlotStrict(cast, actor)) {
            args.setDegradedCues((prev) =>
              mergeDegradedCue(prev, degradedKindForActor(actor), actor ?? 'unknown'),
            );
          }
        }
        if (envelope && args.deliveryLog) {
          args.deliveryLog.push({
            intentId: envelope.intent.intentId, activityId: envelope.intent.activityId,
            sceneId: entry.sceneId, kind: cue.kind, channels: [...envelope.intent.channels],
            status: 'rejected', reason: 'no-executable-intent', at: Date.now(),
          });
        }
        return;
      }
      // 所有已映射通道统一提交；只有 accepted 的意图才由 writer 执行。
      const decisions = intents.map((intent) => {
        const decision = session.submit(intent);
        const sessionEntry = decision.entry;
        if (sessionEntry?.kind === 'degraded') {
          args.setDegradedCues((prev) => mergeDegradedReason(prev, sessionEntry.reason));
        }
        return decision;
      });
      if (envelope && args.deliveryLog) {
        const summary = summarizeCueDecisions(decisions);
        args.deliveryLog.push({
          intentId: envelope.intent.intentId,
          activityId: envelope.intent.activityId,
          sceneId: entry.sceneId,
          kind: cue.kind,
          channels: [...envelope.intent.channels],
          ...summary,
          at: Date.now(),
        });
      }
    },
    end() {
      args.setEnded(true);
      args.onSceneEnd();
      // v6.13 M2：收场由会话统一清理（道具/场景组/缩放/客串/动作）
      session.end();
    },
    act(act: SceneAct) {
      applyStageAct({ act, cast, session, enterGuests: args.enterGuests });
    },
  };
}
