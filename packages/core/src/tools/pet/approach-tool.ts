/**
 * v7.9 D1-A：对话内 pet_approach 工具（与 Pet MCP 共用同一引用解析与桌面通道）。
 *
 * 模型只能传 desktop_observe 签发的一次性 targetRef，不能自报坐标；
 * 引用解析复用 core MCP 的 resolvePetApproachToolInput，执行走 ctx.pet → /pet/command。
 */
import {
  PET_APPROACH_TOOL_JSON_SCHEMA,
  PET_MCP_TOOL_DESCRIPTIONS,
  petApproachToolInputSchema,
  type SpatialTargetRegistry,
} from '@wbfm/shared/schemas';
import {
  getSharedApproachTargetRefStore,
} from '../../pet/approach-target-refs';
import {
  resolvePetApproachToolInput,
  type PetApproachTargetRefResolver,
} from '../../mcp/server/pet-approach-refs';
import { ToolArgError, type Tool, type ToolResult } from '../types';

interface ObservationProviderHolder {
  __WBFM_COMPUTER_OBSERVATION_PROVIDER__?: {
    registry?: Pick<SpatialTargetRegistry, 'get'>;
  };
}

/** 默认引用存储：与 desktop_observe 共用 globalThis 单例 provider 的 registry */
function currentResolver(): PetApproachTargetRefResolver | null {
  const registry = (globalThis as ObservationProviderHolder)
    .__WBFM_COMPUTER_OBSERVATION_PROVIDER__?.registry;
  return registry ? getSharedApproachTargetRefStore(registry) : null;
}

function unavailable(): ToolResult {
  return {
    ok: false,
    output: '桌宠接近通道未接线（当前运行环境不支持桌宠指令）',
    summary: '桌宠不可用',
  };
}

export function createPetApproachTool(
  resolveRefs: () => PetApproachTargetRefResolver | null = currentResolver,
): Tool {
  return {
    name: 'pet_approach',
    description: PET_MCP_TOOL_DESCRIPTIONS.pet_approach,
    parameters: PET_APPROACH_TOOL_JSON_SCHEMA,
    permission: 'read',
    run: async (rawArgs, ctx): Promise<ToolResult> => {
      const pet = ctx.pet;
      if (!pet?.approach) return unavailable();
      const parsed = petApproachToolInputSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolArgError(parsed.error.issues.map((issue) => issue.message).join('；'));
      }
      const resolved = resolvePetApproachToolInput(parsed.data, resolveRefs());
      if (!resolved.ok) {
        return {
          ok: false,
          output: JSON.stringify({ ok: false, status: 'rejected', reason: resolved.reason }),
          summary: `接近请求被拒绝：${resolved.reason}`,
        };
      }
      try {
        const response = await pet.approach(resolved.target, ctx.signal);
        const ok = response.ok === true;
        return {
          ok,
          output: JSON.stringify(response),
          summary: ok
            ? (resolved.target.action === 'clear' ? '已取消接近会话' : '已请求接近目标')
            : '接近请求被拒绝',
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, output: message, summary: '接近请求失败' };
      }
    },
  };
}

export const petApproachTool = createPetApproachTool();
