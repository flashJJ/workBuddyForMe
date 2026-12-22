import { strToU8 } from 'fflate';
import type { CapabilityKind } from '@wbfm/shared/schemas';
import { buildSampleScenePack } from './samples/scene-pack';
import { buildSampleContentPack } from './samples/content-pack';
import { buildSamplePropPack } from './samples/prop-pack';
import { buildSampleWallpaperPack } from './samples/wallpaper-pack';
import { buildSampleZip } from './samples/zip';
import {
  sampleEventScriptPayload,
  sampleMcpTemplate,
  sampleMotionPackPayload,
  samplePetActionPayload,
  sampleReportWidgetPayload,
  sampleWorkflowPayload,
} from './samples/sample-pack-payloads';

/** v2.11：九类示例/模板包（下载与测试共用） */

/** 生成示例技能包（保留旧名，兼容既有测试/下载） */
export function buildSampleSkillPack(): Uint8Array {
  const skill = {
    name: 'capability-demo',
    description: '能力包示例技能：需要当前时间时先查本机时钟',
    version: '1.0.0',
    permissions: ['read'],
    promptTemplates: [
      {
        name: 'demo',
        order: 0,
        content: '当用户询问当前时间或日期时，先调用 current_time，再给出本地时间。',
      },
    ],
    allowedTools: ['current_time'],
    examples: [
      { title: '现在几点', userQuery: '现在几点？', expectedBehavior: '调用 current_time 后回答' },
    ],
  };
  return buildSampleZip(
    {
      id: 'com.wbfm.sample.capability-demo',
      version: '1.0.0',
      kind: 'skill',
      name: '能力包示例技能',
      description: '安装后出现一个可用 current_time 的示例技能；停用即移除。',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [],
    },
    [{ path: 'payload/skill.json', bytes: strToU8(JSON.stringify(skill, null, 2)) }],
  );
}

/** 生成示例包：九类均返回 ZIP；mcp 为模板包，pet-action 需注入 VRMA */
export function buildSamplePack(
  kind: CapabilityKind,
  options: { motionAsset?: Uint8Array } = {},
): Uint8Array {
  if (kind === 'skill') return buildSampleSkillPack();
  if (kind === 'workflow') {
    return buildSampleZip(
      {
        id: 'com.example.sample.workflow',
        version: '1.0.0',
        kind: 'workflow',
        name: '示例工作流：一页摘要',
        description: '安装后立即发布，可在工作流列表试运行；停用后保留运行历史。',
        permissions: ['workflow:install'],
        entry: 'payload/workflow.json',
        dependencies: [],
      },
      [{ path: 'payload/workflow.json', bytes: sampleWorkflowPayload() }],
    );
  }
  if (kind === 'pet-action') {
    return buildSampleZip(
      {
        id: 'com.example.sample.pet-action',
        version: '1.0.0',
        kind: 'pet-action',
        name: '示例动作：打招呼',
        description: '安装后进入动作池；停用即移除。',
        permissions: ['pet:action'],
        entry: 'payload/action.json',
        dependencies: [],
      },
      samplePetActionPayload(options.motionAsset),
    );
  }
  if (kind === 'event-script') {
    return buildSampleZip(
      {
        id: 'com.example.sample.event-script',
        version: '1.0.0',
        kind: 'event-script',
        name: '示例剧本：晚安小仪式',
        description: '安装后短语触发剧本；停用后不再触发。',
        permissions: ['events:write'],
        entry: 'payload/script.json',
        dependencies: [],
      },
      [{ path: 'payload/script.json', bytes: sampleEventScriptPayload() }],
    );
  }
  if (kind === 'report-widget') {
    return buildSampleZip(
      {
        id: 'com.example.sample.report-widget',
        version: '1.0.0',
        kind: 'report-widget',
        name: '示例卡片：任务成功率',
        description: '安装后报告页出现卡片；停用即移除。',
        permissions: ['report:widget'],
        entry: 'payload/widget.json',
        dependencies: [],
      },
      [{ path: 'payload/widget.json', bytes: sampleReportWidgetPayload() }],
    );
  }
  if (kind === 'motion-pack') {
    return buildSampleZip(
      {
        id: 'com.example.sample.motion-pack',
        version: '1.0.0',
        kind: 'motion-pack',
        name: '示例动效内容包',
        description: '安装后增加一组自定义姿势；停用即移除。',
        permissions: ['motion:pack'],
        entry: 'payload/motion-pack.json',
        dependencies: [],
      },
      [{ path: 'payload/motion-pack.json', bytes: sampleMotionPackPayload() }],
    );
  }
  if (kind === 'scene-pack') return buildSampleScenePack();
  if (kind === 'content-pack') return buildSampleContentPack();
  if (kind === 'prop-pack') return buildSamplePropPack();
  if (kind === 'wallpaper-pack') return buildSampleWallpaperPack();
  return sampleMcpTemplate();
}
