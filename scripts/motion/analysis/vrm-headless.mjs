/**
 * 无头 VRM/VRMA 加载工具：给离线分析脚本与测试共用。
 * 只依赖 Node 与 three/three-vrm，不启动浏览器、不创建 WebGL 上下文。
 */
import fs from 'node:fs';

/** 为 three-vrm 的 GLB 解析提供最小 DOM 桩；不启动浏览器、不渲染贴图。 */
export function installHeadlessGlobals() {
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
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
}

installHeadlessGlobals();

export const THREE = await import('three');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { VRMLoaderPlugin, VRMUtils } = await import('@pixiv/three-vrm');
const { VRMAnimationLoaderPlugin, createVRMAnimationClip } = await import('@pixiv/three-vrm-animation');

export { GLTFLoader, VRMLoaderPlugin, VRMUtils, VRMAnimationLoaderPlugin, createVRMAnimationClip };

function toArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

export async function parseGlbWith(buffer, register) {
  const loader = new GLTFLoader();
  if (register) loader.register(register);
  return new Promise((resolve, reject) => loader.parse(toArrayBuffer(buffer), '', resolve, reject));
}

function resolveRig(vrm, options) {
  if (options.rig === 'vrm0' || options.rig === 'vrm1') return options.rig;
  if (typeof options.rotateVrm0 === 'boolean') return options.rotateVrm0 ? 'vrm0' : 'vrm1';
  return vrm?.meta?.metaVersion === '0' ? 'vrm0' : 'vrm1';
}

/**
 * 加载 VRM 模型；VRM0 默认执行 VRMUtils.rotateVRM0，VRM1 不旋转。
 * @returns {Promise<{ scene: object, vrm: object, glb: object, rig: 'vrm0'|'vrm1' }>}
 */
export async function loadVrmModel(file, options = {}) {
  if (!file) throw new Error('loadVrmModel 需要 VRM 文件路径');
  const buffer = fs.readFileSync(file);
  const glb = await parseGlbWith(buffer, (parser) => new VRMLoaderPlugin(parser));
  const vrm = glb.userData?.vrm;
  if (!vrm) throw new Error(`VRM 加载失败：未产出 vrm 实例（${file}）`);
  const rig = resolveRig(vrm, options);
  if (options.rotateVrm0 ?? (rig === 'vrm0')) VRMUtils.rotateVRM0(vrm);
  return { scene: glb.scene, vrm, glb, rig };
}

/**
 * 把 VRMA 缓冲区加载为绑定到指定 VRM 的 AnimationClip。
 * @returns {Promise<{ clip: object, animation: object, glb: object }>}
 */
export async function loadVrmaClip(vrmaBuffer, vrm) {
  if (!vrmaBuffer) throw new Error('loadVrmaClip 需要 VRMA 文件内容');
  if (!vrm) throw new Error('loadVrmaClip 需要已加载的 vrm 实例');
  const glb = await parseGlbWith(vrmaBuffer, (parser) => new VRMAnimationLoaderPlugin(parser));
  const animation = glb.userData?.vrmAnimations?.[0];
  if (!animation) throw new Error('VRMA 加载失败：未产出 vrmAnimations');
  const originalWarn = console.warn;
  console.warn = () => {};
  let clip;
  try {
    clip = createVRMAnimationClip(animation, vrm);
  } finally {
    console.warn = originalWarn;
  }
  return { clip, animation, glb };
}
