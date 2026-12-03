import type { GuestCard, SceneGuest } from '@wbfm/shared/schemas';

/**
 * v6.13 M1：客串角色卡（内容包 `guests.json`）。
 *
 * 卡片提供模型、名字、默认尺寸与声线；剧本 `Scene.guests` 可内联覆盖。
 * 这里只做运行时叠加与解析，引用校验在加载期用 shared 统一校验器完成。
 */
let cards: Readonly<Record<string, GuestCard>> = {};

/** 注册内容包角色卡（同 id 重复注册幂等覆盖） */
export function registerGuestCards(input: readonly GuestCard[]): void {
  const next: Record<string, GuestCard> = { ...cards };
  for (const card of input) next[card.id] = card;
  cards = next;
}

export function resetGuestCards(): void {
  cards = {};
}

export function guestCard(id: string): GuestCard | null {
  return cards[id] ?? null;
}

export function guestCardIds(): string[] {
  return Object.keys(cards);
}

/**
 * 剧本客串声明补全：缺 model/name/scale 时取角色卡。
 * 仍无法解析的（无内联模型且无卡片）丢弃并记问题，交给调用方展示。
 */
export function resolveSceneGuests(guests?: readonly SceneGuest[]): {
  guests: SceneGuest[];
  problems: string[];
} {
  const resolved: SceneGuest[] = [];
  const problems: string[] = [];
  for (const guest of guests ?? []) {
    const card = cards[guest.id];
    const model = guest.model ?? card?.model;
    if (!model) {
      problems.push(`guest:card:missing:${guest.id}`);
      continue;
    }
    resolved.push({
      ...guest,
      model,
      ...(guest.name ?? card?.name ? { name: guest.name ?? card?.name } : {}),
      ...(guest.scale ?? card?.scale ? { scale: guest.scale ?? card?.scale } : {}),
      ...(guest.voice ?? card?.voice ? { voice: guest.voice ?? card?.voice } : {}),
    });
  }
  return { guests: resolved, problems };
}
