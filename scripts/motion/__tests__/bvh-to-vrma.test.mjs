import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVrma, parseBvh } from '../bvh-to-vrma.mjs';

// 单位为厘米；两条腿的髋/膝/脚结构足以驱动贴地 FK，不依赖外部动作文件。
const BVH = `HIERARCHY
ROOT Hips
{
  OFFSET 0 90 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation
  JOINT LeftUpLeg
  {
    OFFSET 10 0 0
    CHANNELS 3 Zrotation Yrotation Xrotation
    JOINT LeftLeg
    {
      OFFSET 0 -40 0
      CHANNELS 3 Zrotation Yrotation Xrotation
      JOINT LeftFoot
      {
        OFFSET 0 -40 0
        CHANNELS 3 Zrotation Yrotation Xrotation
        End Site { OFFSET 0 0 10 }
      }
    }
  }
  JOINT RightUpLeg
  {
    OFFSET -10 0 0
    CHANNELS 3 Zrotation Yrotation Xrotation
    JOINT RightLeg
    {
      OFFSET 0 -40 0
      CHANNELS 3 Zrotation Yrotation Xrotation
      JOINT RightFoot
      {
        OFFSET 0 -40 0
        CHANNELS 3 Zrotation Yrotation Xrotation
        End Site { OFFSET 0 0 10 }
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.033333
${frame(0, 90, 0)}
${frame(12, 92, 8)}
`;

function frame(x, y, z) {
  return [x, y, z, 0, 0, 0, ...Array(18).fill(0)].join(' ');
}

function hipsTranslation(options) {
  const { json, bin } = buildVrma(parseBvh(BVH), { fps: 30, ...options });
  const hips = json.extensions.VRMC_vrm_animation.humanoid.humanBones.hips.node;
  const channel = json.animations[0].channels.find(c => c.target.node === hips && c.target.path === 'translation');
  if (!channel) return { node: json.nodes[hips], values: null };
  const sampler = json.animations[0].samplers[channel.sampler];
  const accessor = json.accessors[sampler.output];
  const view = json.bufferViews[accessor.bufferView];
  const offset = view.byteOffset + (accessor.byteOffset ?? 0);
  const values = Array.from({ length: accessor.count }, (_, i) =>
    Array.from({ length: 3 }, (_, axis) => Number(bin.readFloatLE(offset + (i * 3 + axis) * 4).toFixed(6))));
  return { node: json.nodes[hips], values };
}

test('B-164 root/ground 四种组合保持各自的 XYZ 语义', () => {
  const plain = hipsTranslation({ rootMotion: false, ground: false });
  const root = hipsTranslation({ rootMotion: true, ground: false });
  const ground = hipsTranslation({ rootMotion: false, ground: true });
  const both = hipsTranslation({ rootMotion: true, ground: true });

  assert.equal(plain.values, null, '无 root/ground 时不生成髋位移轨道');
  assert.deepEqual(root.values, [[0, 0.9, 0], [0.12, 0.92, 0.08]]);

  assert.ok(ground.values, 'ground 必须生成逐帧 Y 轨道');
  assert.equal(ground.values.length, 2);
  assert.equal(ground.values[0][0], 0);
  assert.equal(ground.values[0][2], 0);
  assert.ok(ground.values[0][1] > 0, '脚相对髋为负 Y，贴地后髋部高度应为正');
  assert.ok(Math.abs(ground.values[0][1] - 0.8) < 1e-6, '两段腿各 40cm，静止髋高应为 80cm');
  assert.ok(Math.abs(ground.node.translation[1] - ground.values.reduce((sum, row) => sum + row[1], 0) / 2) < 1e-6);

  assert.deepEqual(both.values.map(row => [row[0], row[2]]), root.values.map(row => [row[0], row[2]]),
    'ground 不得改写 rootMotion 保留的 X/Z');
  assert.deepEqual(both.values.map(row => row[1]), ground.values.map(row => row[1]),
    'root+ground 的 Y 必须与 ground-only 完全一致，不得重复叠加原始根 Y');
  assert.equal(both.node.translation[1], ground.node.translation[1], 'restHipsPosition 的 groundBase 保持一致');
});
