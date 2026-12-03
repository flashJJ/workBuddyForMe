import type { StagePropPlacement } from '../prop-asset';

/**
 * v6.9.1：场景组按占用者分槽。
 *
 * presence / 剧本 / 舞台指令各自一份落点，合并后一次下发；同一道具被多方占用时
 * 先登记者优先。任何一方收起只清自己的槽，不会误删别人仍在显示的桌子。
 */
export class StageSceneSlots {
  private readonly slots = new Map<string, readonly StagePropPlacement[]>();

  constructor(private readonly apply: (placements: readonly StagePropPlacement[]) => void) {}

  set(owner: string, placements: readonly StagePropPlacement[] | null): void {
    if (!placements || placements.length === 0) this.slots.delete(owner);
    else this.slots.set(owner, placements);
    this.apply(this.merge());
  }

  clear(): void {
    this.slots.clear();
  }

  private merge(): StagePropPlacement[] {
    const merged = new Map<string, StagePropPlacement>();
    for (const list of this.slots.values()) {
      for (const placement of list) {
        if (!merged.has(placement.id)) merged.set(placement.id, placement);
      }
    }
    return [...merged.values()];
  }
}
