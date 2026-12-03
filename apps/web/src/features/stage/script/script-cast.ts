import type { SceneGuest, StageCastMember, StageSlot } from '@wbfm/shared/schemas';
import { THEATER_CAST } from '../theater/episodes/cast';

/**
 * v6.0 M5：剧本 cast → 舞台席位映射。
 *
 * v6.12：常驻角色占 left/center/right；客串（cast 里 `guest:<id>`）占
 * guest1/guest2，模型来自 `scene.guests` 声明。未知角色不再静默顶替，
 * cue 层用 `actorSlotStrict` 拒绝并计入降级。
 */

const SLOT_ORDER: readonly StageSlot[] = ['left', 'center', 'right', 'farRight', 'guest1', 'guest2'];
const RESIDENT_SLOTS: readonly StageSlot[] = ['left', 'center', 'right'];

export interface ScriptCastGuest {
  id: string;
  slot: StageSlot;
  /** 形象 id（AvatarCanvasRouter 直接消费） */
  model: string;
  name: string;
  entranceAt: number;
  /** null = 演到场景结束 */
  exitAt: number | null;
  scale: { from: number; to: number; durationMs: number };
}

export interface ScriptCast {
  members: StageCastMember[];
  /** `actor:<id>` 与裸 id 都映射到槽位 */
  slotByActor: Map<string, StageSlot>;
  defaultActor: string | null;
  defaultSlot: StageSlot;
  /** v6.12：客串排期（按 cast 中的 guest 引用顺序） */
  guests: ScriptCastGuest[];
}

export function actorRef(actor: string): string {
  return actor.trim().replace(/^actor:/, '');
}

function guestSlot(index: number): StageSlot {
  return index === 0 ? 'guest1' : 'guest2';
}

/** 按剧本 cast 组建舞台演员表；cast 为空时用雪团居中 */
export function buildScriptCast(
  cast?: readonly string[],
  guests?: readonly SceneGuest[],
): ScriptCast {
  const requested = (cast ?? []).map(actorRef).filter(Boolean);
  const wanted = requested.length > 0 ? requested : ['xuetuan'];
  const guestById = new Map((guests ?? []).map((guest) => [guest.id, guest]));
  const used = new Set<StageSlot>();
  const members: StageCastMember[] = [];
  const slotByActor = new Map<string, StageSlot>();
  const guestSchedules: ScriptCastGuest[] = [];

  for (const refId of wanted) {
    if (refId.startsWith('guest:')) {
      const id = refId.slice('guest:'.length);
      const guest = guestById.get(id);
      const index = guestSchedules.length;
      // v6.13：模型可由 guests.json 角色卡补全；两处都没有时丢弃
      if (!guest?.model || index >= 2) continue;
      const slot = guestSlot(index);
      used.add(slot);
      members.push({
        slot,
        kind: 'assistant',
        refId: `guest:${guest.id}`,
        displayName: guest.name ?? guest.id,
        avatarModelId: guest.model,
        expression: 'neutral',
      });
      slotByActor.set(`guest:${guest.id}`, slot);
      slotByActor.set(`actor:guest:${guest.id}`, slot);
      guestSchedules.push({
        id: guest.id,
        slot,
        model: guest.model,
        name: guest.name ?? guest.id,
        entranceAt: guest.entranceAt ?? 0,
        exitAt: guest.exitAt ?? null,
        scale: {
          from: guest.scale?.from ?? 0.82,
          to: guest.scale?.to ?? 1,
          durationMs: guest.scale?.durationMs ?? 600,
        },
      });
      continue;
    }
    const known = THEATER_CAST.find(
      (member) => member.refId === refId && RESIDENT_SLOTS.includes(member.slot) && !used.has(member.slot),
    );
    const fallback = THEATER_CAST.find(
      (member) => RESIDENT_SLOTS.includes(member.slot) && !used.has(member.slot),
    );
    const member = known ?? fallback;
    if (!member) continue;
    used.add(member.slot);
    members.push(member);
    slotByActor.set(`actor:${refId}`, member.slot);
    slotByActor.set(refId, member.slot);
  }

  members.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  const defaultActor = wanted[0] ? (wanted[0].startsWith('guest:') ? wanted[0] : `actor:${wanted[0]}`) : null;
  const defaultSlot = (defaultActor && slotByActor.get(defaultActor)) || 'center';
  return { members, slotByActor, defaultActor, defaultSlot, guests: guestSchedules };
}

/** cue.actor → 槽位；缺省用主角，未知角色也回主角（旧入口，保留兼容） */
export function actorSlot(cast: ScriptCast, actor?: string): StageSlot {
  if (!actor) return cast.defaultSlot;
  return cast.slotByActor.get(actor) ?? cast.slotByActor.get(actorRef(actor)) ?? cast.defaultSlot;
}

/** v6.12：严格映射——未知 actor 返回 null（剧本 cue fail-closed） */
export function actorSlotStrict(cast: ScriptCast, actor?: string): StageSlot | null {
  if (!actor) return cast.defaultSlot;
  return cast.slotByActor.get(actor) ?? cast.slotByActor.get(actorRef(actor)) ?? null;
}

/** 当前发言者：cue.actor 优先，其次主角 */
export function cueActor(cast: ScriptCast, actor?: string): string {
  return actor ?? cast.defaultActor ?? 'actor:xuetuan';
}
