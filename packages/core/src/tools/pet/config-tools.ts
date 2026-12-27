/**
 * 真机修复：桌宠自身配置工具（对话里的她可直接调用）。
 *
 * 背景：此前对话只注入表演工具（pet_capabilities/say/act/prop/stage/perform/approach），
 * 她无法真正修改自己的大小/配置，只能借 pet_stage camera 特写“显得变大”，导致半身被窗口裁剪。
 * 现在补齐 pet_comfort（大小/舒适度）与 pet_config（剩余行为配置），全部经共享 voiceSettingsUpdateSchema
 * 做边界校验后写入，并把缩放/透明度/安静模式即时同步给桌面端窗口。
 */
import { voiceSettingsUpdateSchema } from '@wbfm/shared/schemas';
import {
  PET_PERFORM_TOOL_DESCRIPTIONS,
  PET_PERFORM_TOOL_INPUT_SCHEMAS,
  petComfortInputSchema,
  petConfigInputSchema,
} from '@wbfm/shared/schemas';
import { ToolArgError, type PetToolConfigSnapshot, type Tool, type ToolContext, type ToolResult } from '../types';

const COMFORT_FIELD_MAP: Record<string, keyof PetToolConfigSnapshot> = {
  size: 'petSize',
  scale: 'petScale',
  opacity: 'petOpacity',
  quiet: 'petQuietMode',
};

const CONFIG_FIELD_MAP: Record<string, keyof PetToolConfigSnapshot> = {
  clickThrough: 'petClickThrough',
  presenceEnabled: 'petPresenceEnabled',
  presenceSensitivity: 'petPresenceSensitivity',
  typingEnabled: 'petTypingEnabled',
  scenePropsEnabled: 'petScenePropsEnabled',
  privacyMode: 'petPrivacyMode',
  roamingEnabled: 'petRoamingEnabled',
  roamingPausePolicy: 'petRoamingPausePolicy',
  proactiveEnabled: 'proactiveEnabled',
  proactiveIdleSeconds: 'proactiveIdleSeconds',
};

function unavailable(): ToolResult {
  return {
    ok: false,
    output: '当前运行环境不支持修改桌宠设置（未注入配置桥）；请到设置页调整',
    summary: '桌宠设置不可用',
  };
}

/** 映射为 voice 设置补丁，并用共享 schema 再校验一次（与设置页/接口同源边界） */
function toVoicePatch(
  input: Record<string, unknown>,
  fieldMap: Record<string, keyof PetToolConfigSnapshot>,
): Partial<PetToolConfigSnapshot> {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    const value = input[key];
    if (value !== undefined) patch[fieldMap[key]!] = value;
  }
  const parsed = voiceSettingsUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    throw new ToolArgError(parsed.error.issues.map((issue) => issue.message).join('；'));
  }
  return patch as Partial<PetToolConfigSnapshot>;
}

function parseInput<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } }, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ToolArgError(parsed.error.issues.map((issue) => issue.message).join('；'));
  }
  return parsed.data;
}

async function applyPatch(
  ctx: ToolContext,
  patch: Partial<PetToolConfigSnapshot>,
  summaryPrefix: string,
): Promise<ToolResult> {
  const bridge = ctx.pet?.config;
  if (!bridge) return unavailable();
  try {
    const before = await Promise.resolve(bridge.read());
    const changed = Object.keys(patch);
    const settings =
      changed.length > 0 ? await Promise.resolve(bridge.update(patch)) : before;
    return {
      ok: true,
      output: JSON.stringify({
        applied: changed.length > 0,
        changed,
        settings,
        note:
          changed.length > 0
            ? '已写入设置并同步窗口/取景；如需再调大小请直接用 pet_comfort 的 size 或 scale'
            : '未传字段，仅返回当前配置',
      }),
      summary: changed.length > 0 ? `${summaryPrefix}：${changed.join('、')}` : '读取桌宠设置',
    };
  } catch (error) {
    return {
      ok: false,
      output: error instanceof Error ? error.message : String(error),
      summary: '调整桌宠设置失败',
    };
  }
}

export const petComfortTool: Tool = {
  name: 'pet_comfort',
  description: PET_PERFORM_TOOL_DESCRIPTIONS.pet_comfort,
  parameters: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_comfort,
  permission: 'write',
  run: async (raw, ctx) => {
    const input = parseInput(petComfortInputSchema, raw);
    return applyPatch(
      ctx,
      toVoicePatch(input as Record<string, unknown>, COMFORT_FIELD_MAP),
      '已调整桌宠大小/舒适度',
    );
  },
};

export const petConfigTool: Tool = {
  name: 'pet_config',
  description: PET_PERFORM_TOOL_DESCRIPTIONS.pet_config,
  parameters: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_config,
  permission: 'write',
  run: async (raw, ctx) => {
    const input = parseInput(petConfigInputSchema, raw);
    return applyPatch(
      ctx,
      toVoicePatch(input as Record<string, unknown>, CONFIG_FIELD_MAP),
      '已更新桌宠配置',
    );
  },
};
