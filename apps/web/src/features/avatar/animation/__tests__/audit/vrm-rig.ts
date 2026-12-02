/**
 * v6.1 T0.1：用真实 VRM 资产在 Node 里重建 normalized rig。
 *
 * 与 three-vrm 的构造口径一致：骨架节点只取绑定姿态的世界坐标、局部旋转为单位元；
 * 这样可以在无浏览器/无 WebGL 的情况下跑真实的姿势与手臂求解器，
 * 用真实骨长审计意图落点（替代纯合成骨架）。
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import type { NormalizedBoneRef } from '../../../pose/bones';

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

/** VRM0 → VRM1（three-vrm normalized）拇指骨名映射 */
const RENAME: Readonly<Record<string, string>> = {
  leftThumbProximal: 'leftThumbMetacarpal',
  leftThumbIntermediate: 'leftThumbProximal',
  rightThumbProximal: 'rightThumbMetacarpal',
  rightThumbIntermediate: 'rightThumbProximal',
};

interface GltfNode {
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GltfJson {
  nodes?: GltfNode[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
  extensions?: { VRM?: { humanoid?: { humanBones?: { bone: string; node: number }[] } } };
}

const jsonCache = new Map<string, GltfJson>();

function readGlbJson(file: string): GltfJson {
  const cached = jsonCache.get(file);
  if (cached) return cached;
  const buf = fs.readFileSync(file);
  if (buf.length < 12 || buf.readUInt32LE(0) !== GLB_MAGIC) throw new Error(`不是 GLB：${file}`);
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    if (type === JSON_CHUNK) {
      const json = JSON.parse(buf.subarray(offset + 8, offset + 8 + length).toString('utf8')) as GltfJson;
      jsonCache.set(file, json);
      return json;
    }
    offset += 8 + length + ((4 - (length % 4)) % 4);
  }
  throw new Error(`GLB 缺少 JSON chunk：${file}`);
}

function buildNodeGraph(json: GltfJson) {
  const nodes = (json.nodes ?? []).map((node) => {
    const object = new THREE.Object3D();
    if (node.matrix) object.applyMatrix4(new THREE.Matrix4().fromArray(node.matrix));
    else {
      object.position.fromArray(node.translation ?? [0, 0, 0]);
      object.quaternion.fromArray(node.rotation ?? [0, 0, 0, 1]);
      object.scale.fromArray(node.scale ?? [1, 1, 1]);
    }
    return object;
  });
  (json.nodes ?? []).forEach((node, index) => {
    for (const child of node.children ?? []) nodes[index]!.add(nodes[child]!);
  });
  const scene = new THREE.Object3D();
  for (const index of json.scenes?.[json.scene ?? 0]?.nodes ?? []) scene.add(nodes[index]!);
  scene.updateMatrixWorld(true);
  return { scene, nodes };
}

export interface ModelRig {
  scene: THREE.Object3D;
  bones: Map<string, NormalizedBoneRef>;
  /** 绑定姿态下的世界坐标（骨长/肩宽/身高的参照） */
  rest: Map<string, THREE.Vector3>;
}

/**
 * 从 VRM 文件重建 normalized rig。
 * @param keep 需要的骨骼名（VRM0 骨名经映射后比较）
 * @param options.rotateVRM0 是否按运行时装 π（false = 模拟 VRM1 语义，仅测试用）
 */
export function loadModelRig(
  file: string,
  keep: readonly string[],
  options: { rotateVRM0?: boolean } = {},
): ModelRig {
  const json = readGlbJson(file);
  const { scene, nodes } = buildNodeGraph(json);
  const humanoid = new Map<string, number>();
  for (const entry of json.extensions?.VRM?.humanoid?.humanBones ?? []) {
    humanoid.set(RENAME[entry.bone] ?? entry.bone, entry.node);
  }

  const kept = new Set(keep);
  const byNode = new Map<number, string>();
  for (const [name, index] of humanoid) if (kept.has(name)) byNode.set(index, name);

  const rest = new Map<string, THREE.Vector3>();
  for (const [index, name] of byNode) {
    rest.set(name, nodes[index]!.getWorldPosition(new THREE.Vector3()));
  }

  // 最近「已保留」的 humanoid 祖先作为父级；未保留的中间骨等价于单位旋转
  const nodeName = new Map<number, string>();
  for (const [index, name] of byNode) nodeName.set(index, name);
  const ancestorOf = (index: number): string | null => {
    let cursor = nodes[index]!.parent;
    while (cursor) {
      const found = nodes.findIndex((node) => node === cursor);
      if (found >= 0 && nodeName.has(found)) return nodeName.get(found)!;
      cursor = cursor.parent;
    }
    return null;
  };

  const boneNodes = new Map<string, THREE.Object3D>();
  for (const [index, name] of byNode) {
    const node = new THREE.Object3D();
    node.name = `Normalized_${name}`;
    const parentName = ancestorOf(index);
    const parentNode = parentName ? boneNodes.get(parentName) : scene;
    (parentNode ?? scene).add(node);
    const parentWorld = parentName ? rest.get(parentName)! : new THREE.Vector3();
    node.position.copy(rest.get(name)!).sub(parentWorld);
    boneNodes.set(name, node);
  }
  // VRM0 模型面向 -Z；运行时（three-vrm + 舞台）把场景转 π 后才是 +Z 朝前、+X 为角色左侧
  if (options.rotateVRM0 !== false) scene.rotation.y = Math.PI;
  scene.updateMatrixWorld(true);

  const bones = new Map<string, NormalizedBoneRef>();
  for (const [name, node] of boneNodes) {
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  }
  return { scene, bones, rest };
}

export const MODEL_FILES = ['xuetuan', 'rankaluli', 'feibi'] as const;

/** 仓库内置模型路径（相对本测试文件定位，避免依赖 cwd） */
export function modelPath(name: string): string {
  return fileURLToPath(new URL(`../../../../../../public/vrm/models/${name}.vrm`, import.meta.url));
}
