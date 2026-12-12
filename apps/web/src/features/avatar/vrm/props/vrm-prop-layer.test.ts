import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPropLayer, type PropAssetLoader } from './vrm-prop-layer';
import { PROPS } from './prop-manifest';

/** 最小 VRM 桩：scene 同时作为舞台根节点 */
function makeVrm() {
  const scene = new THREE.Object3D();
  const hand = new THREE.Object3D(); hand.position.set(-0.2, 0.8, 0);
  const middle = new THREE.Object3D(); middle.position.set(0, -0.08, 0.02); hand.add(middle); scene.add(hand);
  const leftHand = new THREE.Object3D(); leftHand.position.set(0.2, 0.8, 0);
  const leftMiddle = new THREE.Object3D(); leftMiddle.position.set(0, -0.08, 0.02); leftHand.add(leftMiddle); scene.add(leftHand);
  const humanoid = {
    update: () => {},
    getNormalizedBoneNode: () => null,
    getRawBoneNode: (name: string) =>
      (name === 'rightHand' ? hand : name === 'rightMiddleProximal' ? middle
        : name === 'leftHand' ? leftHand : name === 'leftMiddleProximal' ? leftMiddle : null),
  };
  return { vrm: { scene, humanoid } as unknown as VRM, hand, leftHand, stage: scene };
}

/** v6.18：舞台道具统一挂在 propRoot 下；测试从根节点里找 */
function propRoot(stage: THREE.Object3D): THREE.Object3D {
  const root = stage.children.find((child) => child.name === 'wbfm-prop-root');
  if (!root) throw new Error('prop root missing');
  return root;
}

function stubLoader(): { loader: PropAssetLoader; created: THREE.Object3D[] } {
  const created: THREE.Object3D[] = [];
  return {
    created,
    loader: {
      load: async () => {
        const object = new THREE.Group();
        object.name = 'wbfm-prop';
        created.push(object);
        return object;
      },
    },
  };
}

/** 可控的加载闸门：先让 attach 停在 pending，再放行 */
function deferred(): {
  promise: Promise<THREE.Object3D>;
  resolve: (value: THREE.Object3D) => void;
} {
  let resolve!: (value: THREE.Object3D) => void;
  const promise = new Promise<THREE.Object3D>((done) => (resolve = done));
  return { promise, resolve };
}

describe('VrmPropLayer（S2 GLB 道具）', () => {
  it('按 manifest 加载并挂到 rightHand raw bone', async () => {
    const { vrm, hand, stage } = makeVrm();
    const { loader, created } = stubLoader();
    const prepared: Array<[string, string]> = [];
    const layer = new VrmPropLayer(
      vrm,
      stage,
      (pose, holdHand) => prepared.push([pose, holdHand]),
      loader,
    );

    await expect(layer.attach('teacup')).resolves.toBe(true);
    await expect(layer.attach('teacup')).resolves.toBe(true); // 幂等
    expect(created).toHaveLength(1);
    expect(hand.children).toContain(created[0]);
    expect(layer.hold).toEqual({ hand: 'right', pose: 'pose.hold-cup' });
    // v6.6：挂载前必须摆该道具自己的 grip，而不是固定端杯姿势
    expect(prepared).toEqual([['pose.hold-cup', 'right']]);
    expect(layer.debug.ids).toEqual(['teacup']);
  });

  it('加载期间立刻进入持物姿态，完成后从 pending 转 attached', async () => {
    const { vrm, stage } = makeVrm();
    const object = new THREE.Group();
    const gate = deferred();
    const layer = new VrmPropLayer(vrm, stage, undefined, { load: () => gate.promise });

    const pending = layer.attach('teacup');
    expect(layer.hold).toEqual({ hand: 'right', pose: 'pose.hold-cup' });
    expect(layer.debug.pending).toEqual(['teacup']);

    gate.resolve(object);
    await expect(pending).resolves.toBe(true);
    expect(layer.debug.pending).toEqual([]);
    expect(layer.debug.ids).toEqual(['teacup']);
  });

  it('detach 移除并释放，允许再次挂载', async () => {
    const { vrm, hand, stage } = makeVrm();
    const { loader } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await layer.attach('teacup');

    expect(layer.detach('teacup')).toBe(true);
    expect(hand.children.some((child) => child.name === 'wbfm-prop')).toBe(false);
    expect(layer.hold).toBeNull();
    expect(layer.detach('teacup')).toBe(false);
  });

  it('加载未完成时 detach 会取消挂载', async () => {
    const { vrm, hand, stage } = makeVrm();
    const object = new THREE.Group();
    object.name = 'wbfm-prop';
    const gate = deferred();
    const layer = new VrmPropLayer(vrm, stage, undefined, { load: () => gate.promise });

    const pending = layer.attach('teacup');
    expect(layer.detach('teacup')).toBe(true);
    gate.resolve(object);
    await expect(pending).resolves.toBe(false);
    expect(hand.children).not.toContain(object);
    expect(layer.hold).toBeNull();
  });

  it('未登记 id 拒绝，dispose 清空全部挂载', async () => {
    const { vrm, hand, stage } = makeVrm();
    const { loader } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.attach('unknown')).resolves.toBe(false);

    await layer.attach('book');
    layer.dispose();
    expect(hand.children.some((child) => child.name === 'wbfm-prop')).toBe(false);
    expect(layer.hold).toBeNull();
  });

  it('stage 道具挂场景根节点，hide 后复用同一对象', async () => {
    const { vrm, stage } = makeVrm();
    const { loader, created } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);

    await expect(layer.show('table')).resolves.toBe(true);
    const object = created[0];
    expect(propRoot(stage).children).toContain(object);
    expect((object as THREE.Object3D).position.x).toBeCloseTo(PROPS.table!.position![0]!);
    expect(layer.hold).toBeNull();

    expect(layer.hide('table')).toBe(true);
    expect(propRoot(stage).children).not.toContain(object);
    await expect(layer.show('table')).resolves.toBe(true);
    expect(created).toHaveLength(1);
    expect(propRoot(stage).children).toContain(object);
  });

  it('hand/stage 动作错配被拒绝', async () => {
    const { vrm, stage } = makeVrm();
    const { loader } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.show('teacup')).resolves.toBe(false);
    await expect(layer.attach('table')).resolves.toBe(false);
  });

  it('S5：pour 倾倒茶杯，flip 打开书封', async () => {
    const { vrm, stage, hand } = makeVrm();
    const cup = new THREE.Group();
    const layer = new VrmPropLayer(vrm, stage, undefined, { load: async () => cup });
    await layer.attach('teacup');
    const base = cup.quaternion.clone();
    layer.update(2400);
    expect(cup.quaternion.angleTo(base)).toBeCloseTo(0, 6);
    expect(layer.use('teacup')).toBe(true);
    layer.update(2400);
    expect(cup.quaternion.angleTo(base)).toBeGreaterThan(0.3);
    expect(hand.children).toContain(cup);
    const book = new THREE.Group();
    const cover = new THREE.Object3D();
    cover.name = 'book-cover';
    book.add(cover);
    const flipLayer = new VrmPropLayer(vrm, stage, undefined, { load: async () => book });
    await flipLayer.attach('book');
    flipLayer.update(1680);
    expect(cover.rotation.y).toBe(0);
    expect(flipLayer.use('book')).toBe(true);
    flipLayer.update(1680);
    expect(cover.rotation.y).toBeLessThan(-0.5);
  });

  it('v4.3：注入包内道具注册表后可加载并挂场景', async () => {
    const { vrm, stage } = makeVrm();
    const { loader, created } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader, () => ({
      'pack.test.cube': {
        id: 'pack.test.cube',
        url: '/api/prop-assets?pack=x&file=y',
        kind: 'stage',
        license: 'CC0-1.0',
        position: [0.1, 0, 0.2],
      },
    }));

    await expect(layer.show('pack.test.cube')).resolves.toBe(true);
    expect(propRoot(stage).children).toContain(created[0]);
    expect(created[0]?.position.x).toBeCloseTo(0.1);
  });

  it('v6.2 M3：双手道具记录 both，左手道具挂左手骨', async () => {
    const { vrm, hand, leftHand, stage } = makeVrm();
    const { loader } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);

    await expect(layer.attach('bowl')).resolves.toBe(true);
    expect(layer.hold).toEqual({ hand: 'both', pose: 'pose.eat-hold' });
    expect(hand.children.some((child) => child.name === 'wbfm-prop-bowl')).toBe(true);

    const leftLayer = new VrmPropLayer(vrm, stage, undefined, loader, () => ({
      'pack.test.left': {
        id: 'pack.test.left',
        url: '/props/flower.glb',
        kind: 'hand',
        license: 'CC0-1.0',
        contact: 0.02,
        lateral: 0.01,
        hand: 'left',
      },
    }));
    await expect(leftLayer.attach('pack.test.left')).resolves.toBe(true);
    expect(leftLayer.hold?.hand).toBe('left');
    expect(leftHand.children.some((child) => child.name === 'wbfm-prop-pack.test.left')).toBe(true);
  });

  it('v6.2 M3：syncStage 挂载/移动/回收共享道具', async () => {
    const { vrm, stage } = makeVrm();
    const { loader, created } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);

    layer.syncStage([
      { id: 'table', x: 0.2, y: 0, z: 0.1, rotationY: 0, scale: 1 },
      { id: 'teacup', x: 0.3, y: 0.26, z: 0.12, rotationY: 0, scale: 1 },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layer.debug.ids).toEqual(expect.arrayContaining(['table', 'teacup']));
    const table = propRoot(stage).children.find((child) => child.name === 'wbfm-prop-table');
    const cup = propRoot(stage).children.find((child) => child.name === 'wbfm-prop-teacup');
    expect(table?.position.x).toBeCloseTo(0.2);
    expect(cup?.position.y).toBeCloseTo(0.26);
    // 落点件是静物：杯子不再播放倾倒动画
    expect(layer.use('teacup')).toBe(false);

    layer.syncStage([{ id: 'table', x: -0.1, y: 0, z: 0.1, rotationY: 0, scale: 1 }]);
    expect(table?.position.x).toBeCloseTo(-0.1);
    // 收杯（不在计划里）立即回收；桌还在
    expect(propRoot(stage).children).not.toContain(cup);
    expect(propRoot(stage).children).toContain(table);

    layer.syncStage([]);
    expect(propRoot(stage).children).not.toContain(table);
    expect(created).toHaveLength(2);
  });

  it('v6.2 M3：桌面上的杯子可直接被拿起挂手', async () => {
    const { vrm, hand, stage } = makeVrm();
    const { loader } = stubLoader();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);

    layer.syncStage([{ id: 'teacup', x: 0.3, y: 0.26, z: 0.12, rotationY: 0, scale: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(propRoot(stage).children.some((child) => child.name === 'wbfm-prop-teacup')).toBe(true);

    await expect(layer.attach('teacup')).resolves.toBe(true);
    expect(propRoot(stage).children.some((child) => child.name === 'wbfm-prop-teacup')).toBe(false);
    expect(hand.children.some((child) => child.name === 'wbfm-prop-teacup')).toBe(true);
  });

  it('v6.3：hide 取消加载中的手持请求，收场后不会「复活」', async () => {
    const { vrm, hand, stage } = makeVrm();
    const object = new THREE.Group();
    object.name = 'wbfm-prop';
    const gate = deferred();
    const layer = new VrmPropLayer(vrm, stage, undefined, { load: () => gate.promise });

    const pending = layer.attach('teacup');
    expect(layer.hold).not.toBeNull();
    expect(layer.hide('teacup')).toBe(true);
    gate.resolve(object);
    await expect(pending).resolves.toBe(false);
    expect(hand.children).not.toContain(object);
    expect(layer.hold).toBeNull();
    expect(layer.debug.pending).toEqual([]);
  });

  it('共享落点取消/销毁后，晚到加载不得复活', async () => {
    for (const disposeFirst of [false, true]) {
      const { vrm, stage } = makeVrm(), gate = deferred();
      const layer = new VrmPropLayer(vrm, stage, undefined, { load: () => gate.promise });
      const root = propRoot(stage);
      layer.syncStage([{ id: 'teacup', x: 0.3, y: 0.26, z: 0.12, rotationY: 0, scale: 1 }]);
      if (disposeFirst) layer.dispose(); else layer.syncStage([]);
      gate.resolve(new THREE.Group());
      await gate.promise.then(() => new Promise(resolve => setTimeout(resolve, 0)));
      expect(layer.debug.ids).toEqual([]);
      expect(root.children).toEqual([]);
    }
  });
});
