import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const PILOTS = path.resolve(HERE, '../pilots');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');

// 无头 GLB 解析只需要最小图片桩；不启动浏览器、不渲染贴图。
globalThis.self = globalThis;
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElementNS: () => {
      const listeners = {};
      return {
        addEventListener(type, cb) { listeners[type] = cb; },
        removeEventListener() {},
        setAttribute() {},
        set src(value) { this._src = value; setImmediate(() => listeners.load?.()); },
        get src() { return this._src; },
      };
    },
  };
}

const THREE = await import('three');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { VRMLoaderPlugin, VRMUtils } = await import('@pixiv/three-vrm');
const { VRMAnimationLoaderPlugin, createVRMAnimationClip } = await import('@pixiv/three-vrm-animation');

async function parseGlbWith(buffer, register) {
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const loader = new GLTFLoader();
  if (register) loader.register(register);
  return new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
}

function worldPos(vrm, name) {
  const v = new THREE.Vector3();
  vrm.humanoid.getNormalizedBoneNode(name).getWorldPosition(v);
  return v;
}

function metrics(vrm, scene, t) {
  vrm.scene.updateMatrixWorld(true);
  const head = worldPos(vrm, 'head');
  const neck = worldPos(vrm, 'neck');
  const right = worldPos(vrm, 'rightHand');
  const left = worldPos(vrm, 'leftHand');
  const headDir = head.clone().sub(neck).normalize();
  const tilt = Math.acos(Math.max(-1, Math.min(1, headDir.y))) * (180 / Math.PI);
  const mid = worldPos(vrm, 'rightMiddleProximal');
  const index = worldPos(vrm, 'rightIndexProximal');
  const little = worldPos(vrm, 'rightLittleProximal');
  const finger = mid.clone().sub(right).normalize();
  const across = index.clone().sub(little).normalize();
  // 手掌朝向：finger × across 的反方向（与实测 VRM0/VRM1 掌心法线一致）
  const palmNormal = finger.cross(across).normalize().negate();
  return {
    handAboveHead: right.y - head.y,
    handDistance: right.distanceTo(left),
    headTilt: tilt,
    palmNormal: palmNormal.toArray(),
  };
}

const CHECKS = {
  'wbfm-wave': (s) => [
    ['rest hand below head', s.get(0).handAboveHead < -0.05],
    ['peak hand above head', s.get(0.75).handAboveHead > 0.15],
    ['peak palm faces forward', s.get(0.75).palmNormal[2] > 0.7],
    ['end hand below head', s.get(1.6).handAboveHead < -0.05],
  ],
  'wbfm-bow': (s) => [
    ['rest upright', s.get(0).headTilt < 12],
    ['peak bow tilt > 35deg', s.get(1.0).headTilt > 35],
    ['end upright', s.get(2.0).headTilt < 12],
  ],
  'wbfm-clap': (s) => [
    ['rest hands apart', s.get(0).handDistance > 0.25],
    ['open pose apart', s.get(0.3).handDistance > 0.18],
    ['clap closed near 1', s.get(0.55).handDistance < 0.08],
    ['clap closed near 2', s.get(1.05).handDistance < 0.08],
    ['end hands apart', s.get(1.8).handDistance > 0.25],
  ],
};
const SAMPLE_TIMES = {
  'wbfm-wave': [0, 0.35, 0.75, 1.4, 1.6],
  'wbfm-bow': [0, 0.8, 1.0, 2.0],
  'wbfm-clap': [0, 0.3, 0.55, 0.8, 1.05, 1.8],
};

test('三条原创试点 VRMA 在 VRM0 与 VRM1 上均可重定向播放', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async () => {
  const models = [
    ['VRM0:xuetuan', VRM0, true],
    ['VRM1:fixture', VRM1, false],
  ];
  const pilots = fs.readdirSync(PILOTS).filter((name) => name.endsWith('.json')).sort();
  for (const [modelName, modelFile, rotateVrm0] of models) {
    for (const file of pilots) {
      const motion = JSON.parse(fs.readFileSync(path.join(PILOTS, file), 'utf8'));
      const { json, bin } = buildVrmaFromMotion(motion);
      const vrmaBuffer = toGlb(json, bin);
      const modelGlb = await parseGlbWith(fs.readFileSync(modelFile), (parser) => new VRMLoaderPlugin(parser));
      const vrm = modelGlb.userData.vrm;
      if (rotateVrm0) VRMUtils.rotateVRM0(vrm);
      const vrmaGlb = await parseGlbWith(vrmaBuffer, (parser) => new VRMAnimationLoaderPlugin(parser));
      const animation = vrmaGlb.userData.vrmAnimations[0];
      assert.ok(animation, `${motion.id}: VRMA loader 未产出动画`);
      const originalWarn = console.warn;
      console.warn = () => {};
      let clip;
      try {
        clip = createVRMAnimationClip(animation, vrm);
      } finally {
        console.warn = originalWarn;
      }
      const mixer = new THREE.AnimationMixer(modelGlb.scene);
      mixer.clipAction(clip).play();
      const samples = new Map();
      for (const t of SAMPLE_TIMES[motion.id]) {
        mixer.setTime(t);
        samples.set(t, metrics(vrm, modelGlb.scene, t));
      }
      for (const [label, pass] of CHECKS[motion.id](samples)) {
        assert.ok(pass, `${modelName} ${motion.id}: ${label} 失败（${JSON.stringify([...samples])}）`);
      }
    }
  }
});
