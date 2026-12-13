/** v6.0 M3：道具交互 cue 执行器（状态机 + 挂载/显隐 + 按场景回收）。 */

import { PropInteraction, type PropCue } from '@wbfm/shared/schemas';
import { PROPS, type PropRegistry, type PropSpec } from '../../vrm/props/prop-manifest';
import type { VrmCueTarget } from './contracts';

export interface PropCueHost {
  controller: VrmCueTarget;
  getProps?: () => PropRegistry | undefined;
  warn: (message: string, ...args: unknown[]) => void;
}

/** 单场道具状态与挂载集合；结束后不抢卸别的场景仍在用的道具 */
export class PropCueDriver {
  private readonly sceneProps = new Map<string, Set<string>>();
  private readonly sceneStates = new Map<string, Map<string, PropInteraction>>();

  constructor(private readonly host: PropCueHost) {}

  apply(cue: PropCue, sceneId: string): void {
    const registry = this.host.getProps?.() ?? PROPS;
    const spec = registry[cue.prop];
    if (!spec) {
      this.host.warn('[VrmCueAdapter] 未登记道具，跳过:', cue.prop);
      return;
    }
    const states = this.sceneStates.get(sceneId) ?? new Map<string, PropInteraction>();
    this.sceneStates.set(sceneId, states);
    const state = states.get(cue.prop) ?? new PropInteraction();
    states.set(cue.prop, state);
    const result = state.apply(cue.action);
    if (!result.ok) {
      this.host.warn('[VrmCueAdapter] 道具状态不允许，跳过:', cue.prop, cue.action, result.reason);
      return;
    }

    switch (cue.action) {
      case 'attach':
      case 'hold':
        if (spec.kind !== 'hand') {
          this.host.warn('[VrmCueAdapter] 道具动作与类型不匹配，跳过:', cue.prop, cue.action);
          return;
        }
        this.setVisible(cue.prop, sceneId, true);
        if (cue.pair) this.applyPair(cue.pair, sceneId, registry);
        return;
      case 'show':
        if (spec.kind !== 'stage') {
          this.host.warn('[VrmCueAdapter] 道具动作与类型不匹配，跳过:', cue.prop, cue.action);
          return;
        }
        this.setVisible(cue.prop, sceneId, true);
        return;
      case 'use':
        // 动画层未就绪时回退为挂载；usePose 驱动手臂/手指
        if (!this.host.controller.useProp?.(cue.prop)) this.setVisible(cue.prop, sceneId, true);
        if (spec.usePose) this.host.controller.playPose?.(spec.usePose, 1800);
        return;
      case 'sit':
        // 直接走控制器的走近/入座序列；道具未就绪时由舞台 StageActor 的重试路径兜底
        this.host.controller.sitAtProp?.(cue.prop);
        return;
      case 'stand':
        this.host.controller.standUp?.();
        return;
      case 'give':
      case 'place':
      case 'put-away':
      case 'detach':
      case 'hide':
        this.setVisible(cue.prop, sceneId, false);
        if (cue.action === 'give' || cue.action === 'place') {
          this.host.warn('[VrmCueAdapter] 对手戏/落点待 M4 舞台合成:', cue.prop, cue.action);
        }
    }
  }

  /** 场景结束：清状态，并卸下本场景挂载的道具 */
  end(sceneId: string): void {
    this.sceneStates.delete(sceneId);
    const props = this.sceneProps.get(sceneId);
    if (!props) return;
    this.sceneProps.delete(sceneId);
    const registry = this.host.getProps?.() ?? PROPS;
    for (const id of props) {
      if ([...this.sceneProps.values()].some((set) => set.has(id))) continue;
      const spec = registry[id];
      if (spec?.kind === 'stage') void this.host.controller.showProp?.(id, false);
      else void this.host.controller.attachProp?.(id, false);
    }
  }

  private applyPair(pair: NonNullable<PropCue['pair']>, sceneId: string, registry: PropRegistry): void {
    for (const id of [pair.base, pair.on]) {
      if (!registry[id]) {
        this.host.warn('[VrmCueAdapter] pair 道具未登记，跳过:', id);
        continue;
      }
      this.setVisible(id, sceneId, true);
    }
  }

  private setVisible(id: string, sceneId: string, on: boolean): void {
    const spec = (this.host.getProps?.() ?? PROPS)[id] as PropSpec | undefined;
    if (!spec) return;
    const controller = this.host.controller;
    const apply = spec.kind === 'stage' ? controller.showProp : controller.attachProp;
    if (!apply) {
      this.host.warn('[VrmCueAdapter] 控制器无对应道具能力，跳过:', id);
      return;
    }
    void apply.call(controller, id, on);
    const props = this.sceneProps.get(sceneId) ?? new Set<string>();
    if (on) props.add(id);
    else props.delete(id);
    if (props.size > 0) this.sceneProps.set(sceneId, props);
    else this.sceneProps.delete(sceneId);
  }
}
