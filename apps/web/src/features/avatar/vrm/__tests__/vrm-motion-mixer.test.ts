import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { MotionMixer } from '../vrm-motion-mixer';
import type { MotionPoolEntry } from '../../motion/motion-segments';

/**
 * 无头 mixer 段调度测试：three 的 AnimationMixer 只操作 Object3D，不需要 WebGL，
 * 因此可在 node 环境直接验证 A → B → C 的播放时序与缺段退化。
 */
function fakeVrm(): VRM {
  const armNode = (name: string) =>
    name === 'leftUpperArm' || name === 'rightUpperArm' ? ({ name } as THREE.Object3D) : null;
  return {
    scene: new THREE.Object3D(),
    humanoid: { getNormalizedBoneNode: armNode },
    update: () => {},
  } as unknown as VRM;
}

function poolEntry(
  clip: THREE.AnimationClip,
  segment: MotionPoolEntry['segment'],
  entryKey: string | null,
): MotionPoolEntry {
  return { clip, name: clip.name, segment, entryKey, mood: 'normal', minRelationshipLevel: null };
}

function armClip(name: string, duration: number): THREE.AnimationClip {
  const track = (node: string) =>
    new THREE.QuaternionKeyframeTrack(`${node}.quaternion`, [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]);
  return new THREE.AnimationClip(name, duration, [track('leftUpperArm'), track('rightUpperArm')]);
}

function activeWeights(mixer: MotionMixer): Record<string, number> {
  const internal = (mixer as unknown as { mixer: THREE.AnimationMixer & { _actions: THREE.AnimationAction[] } }).mixer;
  const out: Record<string, number> = {};
  for (const action of internal._actions) {
    const weight = action.getEffectiveWeight();
    if (weight <= 0.001) continue;
    const name = action.getClip().name;
    out[name] = Math.max(out[name] ?? 0, weight);
  }
  return out;
}

describe('MotionMixer 长按三段式调度', () => {
  it('A 播完自动进 B（循环维持），松手播 C，C 播完回待机', () => {
    const a = new THREE.AnimationClip('A', 1, []);
    const b = new THREE.AnimationClip('B', 1, []);
    const c = new THREE.AnimationClip('C', 1, []);
    const mixer = new MotionMixer(
      fakeVrm(),
      [],
      [poolEntry(a, 'a_start', 'wave'), poolEntry(b, 'b_loop', 'wave'), poolEntry(c, 'c_end', 'wave')],
      null,
    );

    // 初始待机 = 条目的循环段 B
    expect(mixer.idleClipName).toBe('B');

    expect(mixer.beginHoldMotion(() => 0)).toBe(true);
    expect(mixer.currentClipName).toBe('A');
    expect(mixer.isHolding).toBe(true);

    mixer.update(1); // A 播完 → 进 B 段
    expect(mixer.currentClipName).toBe('B');
    expect(mixer.isHolding).toBe(true);

    mixer.endHoldMotion(); // 松手 → C 段
    expect(mixer.currentClipName).toBe('C');

    mixer.update(1); // C 播完 → 回待机
    expect(mixer.isHolding).toBe(false);
    expect(mixer.currentClipName).toBe('B');
  });

  it('只有 single 的条目：长按直接循环维持，松手直接回待机（缺 A / 缺 C 退化）', () => {
    const s = new THREE.AnimationClip('S', 1, []);
    const mixer = new MotionMixer(fakeVrm(), [], [poolEntry(s, 'single', null)], null);
    expect(mixer.idleClipName).toBe('S');

    expect(mixer.beginHoldMotion(() => 0)).toBe(true);
    expect(mixer.currentClipName).toBe('S');
    expect(mixer.isHolding).toBe(true);

    mixer.endHoldMotion();
    expect(mixer.isHolding).toBe(false);
    expect(mixer.currentClipName).toBe('S');
  });

  it('directive：旧 key 不能停新播放；assetId 兼容清理；自然结束发 settled', () => {
    const idle = new THREE.AnimationClip('idle', 4, []);
    const wave = new THREE.AnimationClip('wave', 1, []);
    const nod = new THREE.AnimationClip('nod', 1, []);
    const mixer = new MotionMixer(fakeVrm(), [], [poolEntry(idle, 'single', null)], null);
    const settled: string[] = [];
    mixer.onDirectiveSettled((key) => settled.push(key));

    mixer.playDirectiveClip('request-1', 'vrma:wave', wave);
    expect(mixer.directiveClipId).toBe('request-1');
    expect(mixer.stopDirectiveClip('request-0')).toBe(false);
    expect(mixer.directiveClipId).toBe('request-1');

    mixer.playDirectiveClip('request-2', 'vrma:nod', nod);
    expect(settled).toEqual(['request-1']);
    expect(mixer.stopDirectiveClip('request-1')).toBe(false);
    expect(mixer.directiveClipId).toBe('request-2');
    expect(mixer.stopDirectiveClip('vrma:nod')).toBe(true);
    expect(settled).toEqual(['request-1', 'request-2']);
    expect(mixer.directiveClipId).toBeNull();
    expect(mixer.idleClipName).toBe('idle');
  });

  it('v7.13 gestureEntries 暴露导入条目；v7.14 过滤无手臂轨道条目，playGestureClip 播完回待机', () => {
    const idle = armClip('idle', 4);
    const dance = armClip('dance', 1);
    const armless = new THREE.AnimationClip('armless', 1, []);
    const mixer = new MotionMixer(
      fakeVrm(), [],
      [poolEntry(idle, 'single', 'g-idle'), poolEntry(dance, 'single', 'g-dance'), poolEntry(armless, 'single', 'g-armless')],
      null,
    );
    expect(mixer.gestureEntries.map((entry) => entry.key)).toEqual(['g-idle', 'g-dance']);
    expect(mixer.playGestureClip(dance)).toBe(true);
    expect(mixer.currentClipName).toBe('dance');
    expect(mixer.gestureControlsArms).toBe(true);
    mixer.update(1.1);
    expect(mixer.currentClipName).toBe('idle');

    // 无手臂轨道的 clip 即使被显式播放也不占用双臂（垂臂层可接手，避免 T-pose）
    expect(mixer.playGestureClip(armless)).toBe(true);
    expect(mixer.gestureControlsArms).toBe(false);
    expect(mixer.activeClipAnimatesArms).toBe(false);
  });

  it('v7.14 连续点击串动作：旧手势淡出、抢占取消回待机，不残留权重 1 的旧 action', () => {
    const idle = armClip('idle', 4);
    const first = armClip('first', 0.3);
    const second = armClip('second', 1);
    const mixer = new MotionMixer(
      fakeVrm(), [],
      [poolEntry(idle, 'single', 'g-idle'), poolEntry(first, 'single', 'g-first'), poolEntry(second, 'single', 'g-second')],
      null,
    );
    expect(mixer.playGestureClip(first)).toBe(true);
    mixer.update(0.2);
    // first 尚未播完（0.3s）就再次点击切到 second
    expect(mixer.playGestureClip(second)).toBe(true);
    mixer.update(0.5);
    const during = activeWeights(mixer);
    expect(during.first ?? 0).toBeLessThan(0.01);
    expect(during.second).toBeGreaterThan(0.5);
    // second 播完回待机并完成交叉淡出：不得残留旧手势权重
    mixer.update(0.8);
    mixer.update(0.7);
    const settled = activeWeights(mixer);
    expect(settled.first ?? 0).toBeLessThan(0.01);
    expect(settled.second ?? 0).toBeLessThan(0.01);
    expect(settled.idle).toBeGreaterThan(0.9);

    // 叠加反应抢占：取消手势后平滑回待机
    mixer.playGestureClip(first);
    mixer.update(0.1);
    mixer.cancelGesture();
    mixer.update(0.05);
    const cancelling = activeWeights(mixer);
    expect(cancelling.first ?? 0).toBeLessThan(0.99);
    expect(cancelling.idle).toBeGreaterThan(0.01);
    mixer.update(0.4);
    const afterCancel = activeWeights(mixer);
    expect(afterCancel.first ?? 0).toBeLessThan(0.01);
    expect(afterCancel.idle).toBeGreaterThan(0.9);
  });

  it('v7.14 慢点击/长按抢占：cancelHold 清空长按调度并平滑回待机', () => {
    const idle = armClip('idle', 4);
    const alt = armClip('alt', 1);
    const mixer = new MotionMixer(
      fakeVrm(), [],
      [poolEntry(idle, 'single', 'g-idle'), poolEntry(alt, 'single', 'g-alt')],
      null,
    );
    expect(mixer.beginHoldMotion(() => 0)).toBe(true);
    mixer.update(0.15);
    expect(mixer.isHolding).toBe(true);
    mixer.cancelHold();
    expect(mixer.isHolding).toBe(false);
    mixer.update(0.4);
    const weights = activeWeights(mixer);
    expect(weights.idle).toBeGreaterThan(0.9);
    expect(Object.entries(weights).filter(([name]) => name !== 'idle').every(([, value]) => value < 0.01)).toBe(true);
  });

  it('directive 非循环 clip 播完回 idle；播放期间禁止轮播/长按/随机触摸手势', () => {
    const idle = new THREE.AnimationClip('idle', 4, []);
    const other = new THREE.AnimationClip('other', 4, []);
    const wave = new THREE.AnimationClip('wave', 0.2, []);
    const mixer = new MotionMixer(
      fakeVrm(), [],
      [poolEntry(idle, 'single', null), poolEntry(other, 'single', null)],
      { enabled: true, seconds: 1 },
    );
    mixer.playDirectiveClip('request-wave', 'vrma:wave', wave);
    expect(mixer.rotateIdleMotion()).toBe(false);
    expect(mixer.beginHoldMotion()).toBe(false);
    expect(mixer.playRandomGesture()).toBe(false);
    mixer.tickRotation(5);
    expect(mixer.directiveClipId).toBe('request-wave');
    mixer.update(0.25);
    expect(mixer.directiveClipId).toBeNull();
    expect(mixer.idleClipName).toBe('idle');
  });

  it('VRMA 接管长按 A 段后，旧 action 停用且不参与后续 mixer', async () => {
    const a = new THREE.AnimationClip('A', 4, []);
    const b = new THREE.AnimationClip('B', 4, []);
    const wave = new THREE.AnimationClip('wave', 0.2, []);
    const mixer = new MotionMixer(
      fakeVrm(), [],
      [poolEntry(a, 'a_start', 'wave'), poolEntry(b, 'b_loop', 'wave')],
      null,
    );
    mixer.beginHoldMotion(() => 0);
    expect(mixer.isHolding).toBe(true);
    const internal = (mixer as unknown as { mixer: THREE.AnimationMixer }).mixer;
    expect((internal as unknown as { _actions: unknown[] })._actions.length).toBeGreaterThan(0);
    const before = (internal as unknown as { _nActiveActions: number })._nActiveActions;
    mixer.playDirectiveClip('request', 'vrma:wave', wave);
    expect(mixer.isHolding).toBe(false);
    mixer.update(0.01);
    const afterTakeover = (internal as unknown as { _nActiveActions: number })._nActiveActions;
    expect(afterTakeover).toBeLessThan(before + 1);
    mixer.update(0.25);
    expect(mixer.directiveClipId).toBeNull();
    expect(mixer.isHolding).toBe(false);
    expect(mixer.idleClipName).toBe('B');
  });

  it('长按期间不轮播待机动作', () => {
    const a = new THREE.AnimationClip('A', 1, []);
    const b = new THREE.AnimationClip('B', 1, []);
    const c = new THREE.AnimationClip('C', 1, []);
    const d = new THREE.AnimationClip('D', 1, []);
    const mixer = new MotionMixer(
      fakeVrm(),
      [],
      [
        poolEntry(a, 'a_start', 'wave'),
        poolEntry(b, 'b_loop', 'wave'),
        poolEntry(c, 'c_end', 'wave'),
        poolEntry(d, 'single', null),
      ],
      { enabled: true, seconds: 1 },
    );

    mixer.beginHoldMotion(() => 0);
    mixer.tickRotation(5); // 超过间隔也应被长按挡住
    expect(mixer.currentClipName).toBe('A');
  });
});
