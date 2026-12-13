/**
 * v6.1 L1：剧本道具 cue → 各槽的 3D 道具指令。
 *
 * 只有 VRM 有道具层；Live2D 仍只更新 HUD 文本。这里做纯映射，
 * 加载/挂接交给各角色自己的 VrmController，不在这里碰渲染。
 */

import type { PropCue, StageSlot } from '@wbfm/shared/schemas';
import { actorSlot, type ScriptCast } from './script-cast';

/** 舞台道具动作：show/attach 只触发一次，use 在道具就绪后重试 */
export type StagePropAction = 'show' | 'hide' | 'attach' | 'detach' | 'use' | 'sit' | 'stand';

export interface StagePropCue {
  action: StagePropAction;
  prop: string;
  /** 成对道具的承托件（桌/凳/垫）；先出承托件再挂手持件 */
  base?: string;
  /** 内部路由：进入座椅通道（不覆盖该席最近一次手持道具 cue） */
  seat?: boolean;
}

export interface StagePropOp {
  slot: StageSlot;
  cue: StagePropCue;
}

/** v6.10：舞台场景组指令（scene=null 表示收起）；key 变化才执行 */
export interface StageSceneCue {
  scene: string | null;
  key: number;
}

/**
 * 把 cue 拆成「哪个槽做什么」：give 拆成施予者 detach + 接收者 attach。
 * place 在这里保留 show 兜底；实际落点由舞台共享计划（planPropCue）消费。
 */
export function resolvePropCue(cue: PropCue, cast: ScriptCast): StagePropOp[] {
  const slot = actorSlot(cast, cue.actor);
  const base = cue.pair?.base;
  switch (cue.action) {
    case 'give': {
      const target = actorSlot(cast, cue.target);
      if (target === slot) return [{ slot, cue: { action: 'attach', prop: cue.prop } }];
      return [
        { slot, cue: { action: 'detach', prop: cue.prop } },
        { slot: target, cue: { action: 'attach', prop: cue.prop } },
      ];
    }
    case 'hold':
    case 'attach':
      return [{ slot, cue: { action: 'attach', prop: cue.prop, base } }];
    case 'use':
      return [{ slot, cue: { action: 'use', prop: cue.prop, base } }];
    case 'sit':
    case 'stand':
      return [{ slot, cue: { action: cue.action, prop: cue.prop, seat: true } }];
    case 'show':
    case 'place':
      return [{ slot, cue: { action: 'show', prop: cue.prop } }];
    case 'hide':
      return [{ slot, cue: { action: 'hide', prop: cue.prop } }];
    case 'detach':
    case 'put-away':
      return [{ slot, cue: { action: 'detach', prop: cue.prop } }];
    default:
      return [];
  }
}
