import type { SceneAct, SessionIntent } from '@wbfm/shared/schemas';
import { cueToIntents } from '../../session';
import type { ScriptCast } from '../script-cast';

/**
 * v6.16 M1：进入新幕的换场编排（从 use-stage-script 拆出守行数门禁）。
 *
 * 清掉上一幕的动作/道具/场景组/缩放，再对本幕场景组逐席 show、
 * 更新在场客串并记录幕次；客串清理只由幕声明接管。
 */
export interface StageActSession {
  end: (trigger: 'act') => void;
  submit: (intent: SessionIntent) => unknown;
  enterAct: (act: string | null) => void;
}

export function applyStageAct(args: {
  act: SceneAct;
  cast: ScriptCast;
  session: StageActSession;
  enterGuests: (guestIds: readonly string[]) => void;
}): void {
  const { act, cast, session } = args;
  session.end('act');
  if (act.scene) {
    for (const member of cast.members) {
      if (member.refId.startsWith('guest:')) continue;
      const cue = {
        kind: 'scene' as const,
        scene: act.scene,
        action: 'show' as const,
        actor: member.refId,
      };
      for (const intent of cueToIntents(cue, cast, Math.round(act.at))) {
        session.submit(intent);
      }
    }
  }
  args.enterGuests(act.guests ?? []);
  session.enterAct(act.id);
}
