import { strToU8 } from 'fflate';
import { buildSampleZip } from './zip';

function sampleContentPackPayload(): Uint8Array {
  const payload = {
    name: '示例统一内容包',
    description: '声明统一动作 ID、安全交互链与 pack.* 场景，并给出能力缺失/降级说明。',
    actions: ['procedural:motion.wave', 'pose:pose.bow'],
    requires: ['body', 'face'],
    interactions: [
      {
        id: 'pack.sample-hello',
        triggerKey: 'touch::head::tap',
        priority: 'normal',
        cooldownMs: 800,
        actions: [
          { type: 'controller.flashExpression', tag: 'joy', durationMs: 1600 },
          { type: 'controller.playSquash', scaleX: 1.04, scaleY: 0.96, durationMs: 320 },
        ],
      },
    ],
    scenes: [
      {
        id: 'pack.sample.nod-wave',
        triggers: ['touch::head::tap'],
        priority: 2,
        cooldownMs: 5_000,
        interrupt: 'all',
        beats: [
          { at: 0, cue: { kind: 'gesture', gesture: 'nod', intensity: 0.6 } },
          { at: 200, cue: { kind: 'motion', motion: 'procedural:motion.wave' } },
        ],
      },
    ],
  };
  return strToU8(JSON.stringify(payload, null, 2));
}

/** v7.71 U6-2：统一内容包示例（声明校验/内容快照测试共用） */
export function buildSampleContentPack(): Uint8Array {
  return buildSampleZip(
    {
      id: 'com.example.sample.content-pack',
      version: '1.0.0',
      kind: 'content-pack',
      name: '示例统一内容包',
      description: '安装后声明统一动作引用、交互链与场景；停用即失效。',
      permissions: ['content:pack'],
      entry: 'payload/content-pack.json',
      dependencies: [],
    },
    [{ path: 'payload/content-pack.json', bytes: sampleContentPackPayload() }],
  );
}
