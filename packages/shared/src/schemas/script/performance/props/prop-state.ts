/**
 * v6.0 M3：道具交互状态机（纯函数）。
 *
 * 语义：
 * - hold / attach：拿起（未持有 → 持有）
 * - use：使用一次（必须已持有；使用后仍持有）
 * - give：递给别人（持有 → 已交出）
 * - place：放到场景（持有 → 已放置）
 * - put-away / detach / hide：收起（任意 → 未持有）
 * - show：场景道具出现（未持有 → 已放置）
 */

import type { ScriptPropAction } from '../../cues';

/** 单场最多同屏道具数（含 pair 的两件） */
export const MAX_PROPS_PER_SCENE = 4;

export type PropLifecycle = 'absent' | 'held' | 'placed' | 'given';

export interface PropActionResult {
  ok: boolean;
  status: PropLifecycle;
  reason?: string;
}

export class PropInteraction {
  private status: PropLifecycle = 'absent';

  get current(): PropLifecycle {
    return this.status;
  }

  apply(action: ScriptPropAction): PropActionResult {
    switch (action) {
      case 'attach':
      case 'hold':
        this.status = 'held';
        return { ok: true, status: this.status };
      case 'show':
        this.status = 'placed';
        return { ok: true, status: this.status };
      case 'use':
        return this.status === 'held'
          ? { ok: true, status: this.status }
          : { ok: false, status: this.status, reason: 'use 需要先 hold' };
      case 'give':
        if (this.status !== 'held') {
          return { ok: false, status: this.status, reason: 'give 需要先 hold' };
        }
        this.status = 'given';
        return { ok: true, status: this.status };
      case 'place':
        if (this.status !== 'held') {
          return { ok: false, status: this.status, reason: 'place 需要先 hold' };
        }
        this.status = 'placed';
        return { ok: true, status: this.status };
      case 'put-away':
      case 'detach':
      case 'hide':
        this.status = 'absent';
        return { ok: true, status: this.status };
      case 'sit':
      case 'stand':
        // 座椅本身仍是场景道具；演员坐姿由控制器序列管理，不改变道具生命周期
        return { ok: true, status: this.status };
    }
  }

  reset(): void {
    this.status = 'absent';
  }
}
