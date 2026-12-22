/** 示例包 payload 构造（批次 23 从 samples.ts 外提，守 260 行预警） */
import { strToU8 } from 'fflate';
import { ApiError } from '@wbfm/shared/errors';
import { buildSampleZip, type SamplePackFile } from './zip';

export function sampleWorkflowPayload(): Uint8Array {
  return strToU8(
    JSON.stringify(
      {
        name: '示例：一页摘要',
        description: '输入一个主题，生成一段简短摘要后输出。',
        icon: 'sparkles',
        color: 'indigo',
        graph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              position: { x: 0, y: 0 },
              config: {
                label: '开始',
                inputs: [
                  { name: 'topic', type: 'string', required: true, description: '要总结的主题' },
                ],
              },
            },
            {
              id: 'draft',
              type: 'llm',
              position: { x: 280, y: 0 },
              config: {
                label: '生成摘要',
                modelId: '',
                system: '你是简洁的写作助手，只输出摘要正文。',
                user: '请用三句话总结：{{$nodes.start.params.topic}}',
              },
            },
            {
              id: 'end',
              type: 'end',
              position: { x: 560, y: 0 },
              config: { label: '输出', output: '{{$nodes.draft.outputs.text}}' },
            },
          ],
          edges: [
            { id: 'e_start_draft', source: 'start', target: 'draft' },
            { id: 'e_draft_end', source: 'draft', target: 'end' },
          ],
        },
      },
      null,
      2,
    ),
  );
}

export function samplePetActionPayload(motionAsset: Uint8Array | undefined): SamplePackFile[] {
  if (!motionAsset) throw ApiError.validation('示例动作素材缺失');
  const action = {
    name: '示例：打招呼',
    file: 'payload/sample.vrma',
    segment: 'single',
    mood: 'good',
  };
  return [
    { path: 'payload/action.json', bytes: strToU8(JSON.stringify(action, null, 2)) },
    { path: 'payload/sample.vrma', bytes: motionAsset },
  ];
}

export function sampleEventScriptPayload(): Uint8Array {
  return strToU8(
    JSON.stringify(
      {
        definition: {
          id: 'usr.goodnight',
          title: '晚安小仪式',
          priority: 1,
          interruptPolicy: 'ignore',
          cooldownMs: 3600000,
          maxPerDay: 2,
          speechLock: 'queue',
          steps: [
            { kind: 'expression', tag: 'joy' },
            { kind: 'speech', text: '今天也辛苦了，早点休息。' },
            { kind: 'fx', id: 'sparkle' },
          ],
        },
        trigger: { kind: 'phrase', phrases: ['晚安', '睡觉了'] },
      },
      null,
      2,
    ),
  );
}

export function sampleReportWidgetPayload(): Uint8Array {
  return strToU8(
    JSON.stringify(
      {
        title: '近 30 天任务成功率',
        chain: 'task',
        metric: 'success_rate',
        windowDays: 30,
      },
      null,
      2,
    ),
  );
}

export function sampleMcpTemplate(): Uint8Array {
  const server = {
    name: '示例 MCP（模板）',
    transport: 'http',
    url: '',
  };
  const readme = [
    '# MCP 能力包模板',
    '',
    '请把 payload/server.json 中的 url 替换为可用的 MCP HTTP 端点，',
    '补齐清单 checksums 后重新打包安装。',
    '模板包不会自动连接，直接安装会因端点缺失被拒绝（422）。',
  ].join('\n');
  return buildSampleZip(
    {
      id: 'com.example.sample.mcp-template',
      version: '1.0.0',
      kind: 'mcp',
      name: '示例 MCP（模板）',
      description: '模板包：需替换端点后重新打包，不宣称可连。',
      permissions: ['mcp:connect'],
      entry: 'payload/server.json',
      dependencies: [],
    },
    [
      { path: 'payload/server.json', bytes: strToU8(JSON.stringify(server, null, 2)) },
      { path: 'payload/README.md', bytes: strToU8(readme) },
    ],
  );
}

export function sampleMotionPackPayload(): Uint8Array {
  const pose = {
    id: 'com.example.sample.motion-pack.pose.wave',
    mask: { include: ['rightArm'] },
    bones: { rightUpperArm: { z: -0.65 }, rightLowerArm: { z: -0.35 }, rightHand: { z: -0.15 } },
  };
  const payload = { name: '示例动效内容包', poses: [pose], motions: [], behaviors: [] };
  return strToU8(JSON.stringify(payload, null, 2));
}
