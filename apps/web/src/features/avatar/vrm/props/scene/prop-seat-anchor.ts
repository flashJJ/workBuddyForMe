import type * as THREE from 'three';
import type { PropAnimationId } from '../prop-animation';
import { findStageProp, placementPropId, type PropHold, type StagePropPlacement } from '../prop-asset';
import type { PropSpec } from '../prop-spec';
import type { PropRegistry } from '../prop-manifest';

/** 舞台道具实例（VrmPropLayer 的挂载记录，座椅锚定共用） */
export interface AttachedProp {
  id: string;
  object: THREE.Object3D;
  parent: THREE.Object3D;
  hold: PropHold | null;
  animation?: PropAnimationId;
  animationActive: boolean;
  elapsedMs: number;
  baseQuaternion: THREE.Quaternion;
}

/**
 * 座椅实例索引与世界锚定。
 *
 * 普通舞台道具挂在 propRoot 下随演员走位/转身；入座序列开始前把椅子移交给渲染场景，
 * 保留世界变换，这样「走近」才会真的缩短与座面的距离。椅子保持世界坐标，
 * 直到被收起或换模型时随实例一起释放。
 */
export class PropSeatAnchor {
  private readonly pinned = new Set<string>();

  constructor(
    private readonly stage: THREE.Object3D,
    private readonly attached: ReadonlyMap<string, AttachedProp>,
    private readonly placed: ReadonlyMap<string, StagePropPlacement>,
    private readonly getProps: () => PropRegistry,
  ) {}

  /** 优先精确实例键，其次资产 id（单椅场景） */
  find(idOrInstance: string): AttachedProp | undefined {
    return findStageProp(this.attached, this.placed, idOrInstance);
  }

  spec(id: string): PropSpec | undefined {
    return this.getProps()[placementPropId(this.placed.get(id) ?? { id })];
  }

  pin(idOrInstance: string): boolean {
    const prop = this.find(idOrInstance);
    if (!prop) return false;
    if (!this.pinned.has(prop.id)) {
      this.stage.attach(prop.object);
      this.pinned.add(prop.id);
    }
    prop.parent = this.stage;
    return true;
  }

  release(id: string): void {
    this.pinned.delete(id);
  }

  /** 已钉在世界坐标的实例不再接受 propRoot 局部落点同步 */
  isPinned(id: string): boolean {
    return this.pinned.has(id);
  }

  clear(): void {
    this.pinned.clear();
  }
}
