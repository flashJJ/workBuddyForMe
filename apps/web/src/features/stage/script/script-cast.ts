/**
 * v6.0 M5：剧本 cast → 舞台三席映射。
 *
 * actor:<id> 与内置小剧场角色 refId 对齐；未知角色占用空槽作为替身，
 * 保证任何剧本都能开演，同时不把 cue 派给不存在的栏位。
 */

import type { StageCastMember, StageSlot } from '@wbfm/shared/schemas';
import { THEATER_CAST } from '../theater/episodes/cast';

const SLOT_ORDER: readonly StageSlot[] = ['left', 'center', 'right'];

export interface ScriptCast {
  members: StageCastMember[];
  /** `actor:<id>` 与裸 id 都映射到槽位 */
  slotByActor: Map<string, StageSlot>;
  defaultActor: string | null;
  defaultSlot: StageSlot;
}

export function actorRef(actor: string): string {
  return actor.trim().replace(/^actor:/, '');
}

/** 按剧本 cast 组建舞台演员表；cast 为空时用雪团居中 */
export function buildScriptCast(cast?: readonly string[]): ScriptCast {
  const requested = (cast ?? []).map(actorRef).filter(Boolean);
  const wanted = requested.length > 0 ? requested : ['xuetuan'];
  const used = new Set<StageSlot>();
  const members: StageCastMember[] = [];
  const slotByActor = new Map<string, StageSlot>();

  for (const refId of wanted) {
    const known = THEATER_CAST.find((member) => member.refId === refId && !used.has(member.slot));
    const fallback = THEATER_CAST.find((member) => !used.has(member.slot));
    const member = known ?? fallback;
    if (!member) break;
    used.add(member.slot);
    members.push(member);
    slotByActor.set(`actor:${refId}`, member.slot);
    slotByActor.set(refId, member.slot);
  }

  members.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  const defaultActor = wanted[0] ? `actor:${wanted[0]}` : null;
  const defaultSlot = (defaultActor && slotByActor.get(defaultActor)) || 'center';
  return { members, slotByActor, defaultActor, defaultSlot };
}

/** cue.actor → 槽位；缺省用主角，未知角色也回主角 */
export function actorSlot(cast: ScriptCast, actor?: string): StageSlot {
  if (!actor) return cast.defaultSlot;
  return cast.slotByActor.get(actor) ?? cast.slotByActor.get(actorRef(actor)) ?? cast.defaultSlot;
}

/** 当前发言者：cue.actor 优先，其次主角 */
export function cueActor(cast: ScriptCast, actor?: string): string {
  return actor ?? cast.defaultActor ?? 'actor:xuetuan';
}
