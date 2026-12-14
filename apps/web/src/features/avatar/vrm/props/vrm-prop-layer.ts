import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { applyPropAnimation, ensurePourStream } from './prop-animation';
import { PROPS, type PropRegistry, type PropSpec } from './prop-manifest';
import {
  GltfPropLoader,
  applyPropRootTransform,
  applyStagePlacement,
  createPropRoot,
  disposeObject,
  placementPropId,
  type PropAssetLoader,
  type PropHold,
  type PropRootAnchor,
  type StagePropPlacement,
} from './prop-asset';
import { mountHandProp } from './vrm-prop-mount';
import { StageSceneSlots } from './scene/stage-scenes';
import { PropSeatAnchor, type AttachedProp } from './scene/prop-seat-anchor';
import { PropLoadOperations } from './operations/prop-load-operation';

export type { PropAssetLoader, PropHold, StagePropPlacement } from './prop-asset';

export class VrmPropLayer {
  private readonly attached = new Map<string, AttachedProp>();
  private readonly requested = new Map<string, PropHold>();
  private readonly stageRequested = new Set<string>();
  private readonly stagePlaced = new Map<string, StagePropPlacement>();
  private readonly stageScenes = new StageSceneSlots((placements) => this.syncStage(placements));
  /** 座椅实例索引 / 入座时的世界锚定 */
  private readonly seatAnchor: PropSeatAnchor;
  /** GLB 对象池：只加载一次，卸下后仍保留供复用 */
  private readonly loaded = new Map<string, THREE.Object3D>();
  private readonly loading = new Map<string, Promise<THREE.Object3D>>();
  /** 每次 attach/show 的操作代际；旧 abort/晚到结果不得删除新 attempt 的请求。 */
  private readonly operations = new PropLoadOperations();
  private readonly loader: PropAssetLoader;
  private readonly getProps: () => PropRegistry;
  private disposed = false;
  private readonly root: THREE.Group;
  /** T9.2：由 controller 注入；disabled 时 trace 内部直接丢弃 */
  onTrace?: (kind: string, detail?: Record<string, unknown>) => void;
  /** 座椅实例被收起/移除：controller 据此让演员起身或中止走近 */
  onSeatReleased?: (propId: string) => void;

  /**
   * @param stage 渲染场景根节点（不是 vrm.scene）；stage 道具挂这里
   * @param prepare 挂手持道具前把角色摆到该道具的持物姿态（pose + 手）
   */
  constructor(
    private readonly vrm: VRM,
    private readonly stage: THREE.Object3D,
    private readonly prepare?: (pose: string, hand: 'left' | 'right' | 'both') => void,
    loader?: PropAssetLoader, getProps?: () => PropRegistry) {
    this.loader = loader ?? new GltfPropLoader();
    this.getProps = getProps ?? (() => PROPS);
    this.root = createPropRoot(this.stage);
    this.seatAnchor = new PropSeatAnchor(this.stage, this.attached, this.stagePlaced, this.getProps);
  }

  /** v6.18：根 = 演员锚点 × 舞台朝向 × 角色世界缩放；落点与尺寸一起乘 */
  syncRoot(anchor: PropRootAnchor, scale: number): void { applyPropRootTransform(this.root, anchor, scale); }

  get hold(): PropHold | null { return this.requested.values().next().value ?? null; }

  get debug(): { ids: string[]; pending: string[]; hold: PropHold | null } {
    const pending = [...this.requested.keys(), ...this.stageRequested].filter(
      (id, i, all) => all.indexOf(id) === i && !this.attached.has(id),
    );
    return { ids: [...this.attached.keys()], pending, hold: this.hold };
  }

  /** 手持道具：加载并挂到 manifest 指定的手（缺省右手） */
  async attach(id: string, signal?: AbortSignal): Promise<boolean> {
    const spec = this.getProps()[id];
    if (!spec || spec.kind !== 'hand') return false;
    if (this.requested.has(id)) return true;
    const existing = this.attached.get(id); if (existing?.hold) return true;
    // 从桌面拿起：先脱离场景落点，再重新挂手
    if (existing) this.release(id);

    const hold: PropHold = { hand: spec.hand ?? 'right', pose: spec.handPose ?? 'pose.prop-hold' };
    this.requested.set(id, hold);
    const operation = this.operations.begin(id, signal, () => { this.requested.delete(id); }); const owns = operation.owns;
    this.onTrace?.('prop:attach-start', { id, hand: hold.hand, pose: hold.pose });
    try {
      const object = await this.load(id, spec);
      if (this.disposed || signal?.aborted || !owns() || !this.requested.has(id)) return false;
      if (this.attached.get(id)?.hold) return true;
      if (!mountHandProp({
        vrm: this.vrm,
        object,
        spec,
        hold,
        prepare: () => this.prepare?.(hold.pose, hold.hand),
      })) {
        this.requested.delete(id);
        return false;
      }
      if (spec.animation === 'pour') ensurePourStream(object);
      this.onTrace?.('prop:attach-mounted', { id, hand: hold.hand, pose: hold.pose });
      this.attached.set(id, {
        id,
        object,
        parent: object.parent ?? this.vrm.scene,
        hold,
        animation: spec.animation,
        animationActive: false,
        elapsedMs: 0,
        baseQuaternion: object.quaternion.clone(),
      });
      return true;
    } catch (error) {
      if (owns()) this.requested.delete(id);
      console.warn('[VrmPropLayer] 道具加载失败:', spec.url, error);
      return false;
    } finally { operation.close(); }
  }

  /** 场景道具：加载并按 manifest 默认坐标挂到渲染场景根节点 */
  async show(id: string, signal?: AbortSignal): Promise<boolean> {
    const spec = this.getProps()[id];
    if (!spec || spec.kind !== 'stage') return false;
    if (this.attached.has(id)) return true;
    this.stageRequested.add(id);
    const operation = this.operations.begin(id, signal, () => { this.stageRequested.delete(id); }); const owns = operation.owns;
    try {
      const object = await this.load(id, spec);
      if (this.disposed || signal?.aborted || !owns() || !this.stageRequested.has(id) || this.attached.has(id)) return false;
      applyStagePlacement(object, id, spec);
      this.root.add(object);
      this.attached.set(id, {
        id,
        object,
        parent: this.root,
        hold: null,
        animation: spec.animation,
        animationActive: false,
        elapsedMs: 0,
        baseQuaternion: object.quaternion.clone(),
      });
      return true;
    } catch (error) {
      if (owns()) this.stageRequested.delete(id);
      console.warn('[VrmPropLayer] 场景道具加载失败:', spec.url, error);
      return false;
    } finally { operation.close(); }
  }

  /** v6.2 M3 / v6.10：按舞台共享计划同步场景道具；落点表按实例键，资产按 prop 查表。 */
  syncStage(placements: readonly StagePropPlacement[]): void {
    if (this.disposed) return;
    const next = new Set(placements.map((item) => item.id));
    for (const key of [...this.stagePlaced.keys()]) {
      if (next.has(key)) continue;
      this.stagePlaced.delete(key);
      this.stageRequested.delete(key);
      if (!this.requested.has(key) && !this.attached.get(key)?.hold) this.release(key);
    }
    for (const placement of placements) {
      this.stagePlaced.set(placement.id, placement);
      const prop = this.attached.get(placement.id);
      const spec = this.getProps()[placementPropId(placement)];
      // 手正拿着同 id 时不挪动（计划与手持通道交接的短暂窗口）；
      // 已入座锚定的椅子属于世界坐标，不能再按演员局部落点重置。
      if (prop && spec && !prop.hold && !this.seatAnchor.isPinned(placement.id)) applyStagePlacement(prop.object, placement.id, spec, placement);
      else if (!prop) void this.mountPlanned(placement);
    }
  }

  /** v6.9.1：按占用者同步场景组；收起只清自己那一槽，不误删其他通道仍在显示的桌子。 */
  syncStageScene(owner: string, placements: readonly StagePropPlacement[] | null): void { if (!this.disposed) this.stageScenes.set(owner, placements); }

  detach(id: string): boolean {
    const cancelled = this.requested.delete(id);
    const released = this.release(id);
    if (released || cancelled) this.onTrace?.('prop:detach', { id, released, cancelled });
    return released || cancelled;
  }

  /** v6.3：hide 同时取消加载中的手持请求与持物手型，避免收场后道具「复活」 */
  hide(id: string): boolean {
    let cancelled = this.stageRequested.delete(id) || this.requested.delete(id);
    // v6.10：剧本按资产 id 收起时，连带清掉该道具的所有实例（如两把椅子）
    for (const [key, placement] of [...this.stagePlaced]) {
      if (key !== id && placementPropId(placement) !== id) continue;
      this.stagePlaced.delete(key);
      this.stageRequested.delete(key);
      cancelled = this.release(key) || cancelled;
    }
    return this.release(id) || cancelled;
  }

  /** v6.0 M3：使用一次——重置并启动道具动画；未挂载/无动画返回 false */
  use(id: string): boolean {
    const prop = this.attached.get(id);
    if (!prop?.animation) return false;
    prop.elapsedMs = 0; prop.animationActive = true;
    return true;
  }

  /** 座椅实例解析：优先精确实例键，其次资产 id（单椅场景）。 */
  seatProp(idOrInstance: string) { return this.seatAnchor.find(idOrInstance); }
  seatSpec(id: string): PropSpec | undefined { return this.seatAnchor.spec(id); }
  /** 入座前把座椅钉在世界坐标；保留当前世界变换，不随演员走位/转身滑动。 */
  pinSeat(idOrInstance: string): boolean { return this.seatAnchor.pin(idOrInstance); }

  /** 与角色共用同一 dt；在 vrm.update 之后、render 之前调用 */
  update(dtMs: number): void {
    for (const prop of this.attached.values()) {
      if (!prop.animation || !prop.animationActive) continue;
      prop.elapsedMs += dtMs;
      applyPropAnimation(prop.object, prop.baseQuaternion, prop.animation, prop.elapsedMs);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.requested.clear();
    this.stageRequested.clear();
    this.stagePlaced.clear();
    this.seatAnchor.clear();
    this.stageScenes.clear();    for (const prop of this.attached.values()) prop.parent.remove(prop.object);
    this.attached.clear();
    this.stage.remove(this.root);
    for (const object of this.loaded.values()) disposeObject(object);
    this.loaded.clear();
    this.loading.clear();
  }

  /** v6.2 M3：共享落点件的异步挂载（加载期间计划可变，以最新落点为准） */
  private async mountPlanned(placement: StagePropPlacement): Promise<void> {
    const propId = placementPropId(placement);
    const spec = this.getProps()[propId];
    if (!spec) return;
    this.stageRequested.add(placement.id);
    try {
      const template = await this.load(propId, spec);
      const latest = this.stagePlaced.get(placement.id);
      if (this.disposed || !latest || this.attached.has(placement.id)) return;
      // v6.10：同一资产可挂多实例——缓存对象只作模板，每个落点克隆一份
      const object = template.clone(true);
      applyStagePlacement(object, placement.id, spec, latest);
      // 静物不继续倒水：清掉手持阶段可能留下的水柱
      const stream = object.getObjectByName('wbfm-pour-stream');
      if (stream) stream.visible = false;
      this.root.add(object);
      this.attached.set(placement.id, {
        id: placement.id,
        object,
        parent: this.root,
        hold: null,
        // 落点件是静物：桌面上的杯子不应该继续倾倒
        animation: spec.kind === 'stage' ? spec.animation : undefined,
        animationActive: false,
        elapsedMs: 0,
        baseQuaternion: object.quaternion.clone(),
      });
    } catch (error) {
      this.stageRequested.delete(placement.id);
      console.warn('[VrmPropLayer] 共享道具加载失败:', spec.url, error);
    }
  }

  private release(id: string): boolean {
    const prop = this.attached.get(id);
    if (!prop) return false;
    this.seatAnchor.release(id);
    prop.parent.remove(prop.object);
    this.attached.delete(id);
    this.onSeatReleased?.(id);
    return true;
  }

  private load(id: string, spec: PropSpec): Promise<THREE.Object3D> {
    const cached = this.loaded.get(id);
    if (cached) return Promise.resolve(cached);
    const existing = this.loading.get(id);
    if (existing) return existing;

    const promise = this.loader.load(spec.url).then(
      (object) => {
        this.loading.delete(id);
        if (this.disposed) {
          disposeObject(object);
          throw new Error('disposed');
        }
        this.loaded.set(id, object);
        return object;
      },
      (error) => {
        this.loading.delete(id);
        throw error;
      },
    );
    this.loading.set(id, promise);
    return promise;
  }
}
