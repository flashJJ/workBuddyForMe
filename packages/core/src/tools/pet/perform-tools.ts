/**
 * v6.3 M3：桌宠表演内部工具（对话里的她可直接调用）。
 *
 * 工具只做参数校验、轮次配额与回执透出；真正执行经 `ctx.pet` 桥
 * → 桌面控制通道 → M1 指令中继，与 MCP 共用同一条执行器。
 */
import type { ZodType } from 'zod';
import {
  PET_PERFORMANCE_MAX_CALLS_PER_TURN,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORM_TOOL_DESCRIPTIONS,
  PET_PERFORM_TOOL_INPUT_SCHEMAS,
  checkPerformanceBudget,
  closestIds,
  filterPetCapabilityManifest,
  petActInputSchema,
  petCapabilitiesInputSchema,
  petPerformInputSchema,
  petPropInputSchema,
  petSayInputSchema,
  petStageInputSchema,
  suggestCapabilityIds,
  toActDirective,
  toPerformDirective,
  toProgramDirective,
  toPropDirective,
  toSayDirective,
  toSceneDirective,
  toStageDirective,
  type PetPerformanceCommand,
} from '@wbfm/shared/schemas';
import { ToolArgError, type Tool, type ToolContext, type ToolResult } from '../types';
import { petApproachTool } from './approach-tool';
import { petComfortTool, petConfigTool } from './config-tools';

/** 每轮表演类调用上限（能力清单不计入） */
const MAX_CALLS = PET_PERFORMANCE_MAX_CALLS_PER_TURN;
/** 每轮 sequence 段数上限（v7.13：1 → 5，避免一次尝试就被“编排次数已用完”卡住） */
const MAX_SEQUENCES = 5;

function parse<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ToolArgError(parsed.error.issues.map((issue) => issue.message).join('；'));
  }
  return parsed.data;
}

function unavailable(): ToolResult {
  return {
    ok: false,
    output: '桌宠表演桥未接线（当前运行环境不支持桌宠指令）',
    summary: '桌宠不可用',
  };
}

function takeBudget(ctx: ToolContext, kind: 'single' | 'sequence'): ToolResult | null {
  const pet = ctx.pet!;
  if (pet.budget.calls >= MAX_CALLS) {
    return {
      ok: false,
      output: `本轮表演调用已达上限（${MAX_CALLS} 次），请先回复用户再继续`,
      summary: '表演次数已用完',
    };
  }
  if (kind === 'sequence' && pet.budget.sequences >= MAX_SEQUENCES) {
    return {
      ok: false,
      output: `本轮已编排过 ${MAX_SEQUENCES} 段 sequence，请把后续动作合并或改为单步工具`,
      summary: '本轮编排次数已用完',
    };
  }
  pet.budget.calls += 1;
  if (kind === 'sequence') pet.budget.sequences += 1;
  return null;
}

async function runCommand(
  ctx: ToolContext,
  command: PetPerformanceCommand,
  extra?: { program?: { id: string; name: string } },
): Promise<ToolResult> {
  const pet = ctx.pet;
  if (!pet) return unavailable();
  const violation = checkPerformanceBudget(command);
  if (violation) {
    return { ok: false, output: JSON.stringify(violation), summary: '表演超出预算' };
  }
  const budgetError = takeBudget(ctx, command.kind === 'sequence' ? 'sequence' : 'single');
  if (budgetError) return budgetError;
  try {
    const receipt = await pet.perform(command, ctx.signal);
    const completed = receipt.status === 'completed';
    const reason = receipt.reason ? `：${receipt.reason}` : '';
    // P1-3：未知能力时附最接近的候选，让模型能自我修正一次
    const suggestions = !completed && receipt.missing?.length
      ? suggestCapabilityIds(await pet.capabilities(), receipt.missing)
      : [];
    return {
      ok: completed,
      output: JSON.stringify({
        ...receipt,
        ...(extra?.program ? { program: extra.program } : {}),
        ...(suggestions.length > 0 ? { suggestions } : {}),
      }),
      summary: completed ? '表演完成' : `表演${receipt.status}${reason}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, output: message, summary: '表演执行失败' };
  }
}

/** programId 不存在：回可读原因 + 最接近的节目候选（id/名称都参与匹配） */
function programMissing(ctx: ToolContext, programId: string): ToolResult {
  const programs = ctx.pet?.programs?.list() ?? [];
  const candidates = closestIds(
    programs.flatMap((item) => [item.id, item.name]),
    programId,
    3,
  );
  return {
    ok: false,
    output: JSON.stringify({
      status: 'rejected',
      ok: false,
      reason: 'unknown_capability',
      detail: `未知节目 ${programId}`,
      suggestions: candidates.length > 0 ? [{ kind: 'program', id: programId, candidates }] : [],
    }),
    summary: `未知节目 ${programId}`,
  };
}

function tool(
  name: keyof typeof PET_PERFORM_TOOL_INPUT_SCHEMAS,
  run: (raw: unknown, ctx: ToolContext) => Promise<ToolResult> | ToolResult,
  timeoutMs?: number,
): Tool {
  return {
    name,
    description: PET_PERFORM_TOOL_DESCRIPTIONS[name],
    parameters: PET_PERFORM_TOOL_INPUT_SCHEMAS[name],
    // 表演可逆、非破坏；与 todo_write 同级，不触发 HITL
    permission: 'read',
    ...(timeoutMs ? { timeoutMs } : {}),
    run: async (rawArgs, ctx) => run(rawArgs, ctx),
  };
}

export const petCapabilitiesTool = tool('pet_capabilities', async (raw, ctx) => {
  const input = parse(petCapabilitiesInputSchema, raw);
  if (!ctx.pet) return unavailable();
  const manifest = await ctx.pet.capabilities();
  return {
    ok: true,
    output: JSON.stringify(
      filterPetCapabilityManifest(manifest, input, ctx.pet.programs?.list() ?? []),
    ),
    summary: `能力清单 ${manifest.digest}`,
  };
});

export const petSayTool = tool('pet_say', async (raw, ctx) => {
  return runCommand(ctx, toSayDirective(parse(petSayInputSchema, raw)));
});

export const petActTool = tool('pet_act', async (raw, ctx) => {
  return runCommand(ctx, toActDirective(parse(petActInputSchema, raw)));
});

export const petPropTool = tool('pet_prop', async (raw, ctx) => {
  return runCommand(ctx, toPropDirective(parse(petPropInputSchema, raw)));
});

export const petStageTool = tool('pet_stage', async (raw, ctx) => {
  return runCommand(ctx, toStageDirective(parse(petStageInputSchema, raw)));
});

export const petPerformTool = tool(
  'pet_perform',
  async (raw, ctx) => {
    const input = parse(petPerformInputSchema, raw);
    if ('programId' in input) {
      const program = ctx.pet?.programs?.get(input.programId) ?? null;
      if (!program) return programMissing(ctx, input.programId);
      return runCommand(ctx, toProgramDirective(program), {
        program: { id: program.id, name: program.name },
      });
    }
    if ('sceneId' in input) return runCommand(ctx, toSceneDirective(input));
    return runCommand(ctx, toPerformDirective(input));
  },
  // 一段 sequence 最长 120s，给控制通道留 5s 余量
  PET_PERFORMANCE_MAX_SEQUENCE_MS + 5_000,
);

/** 注册进 ALL_TOOLS 的完整工具集；deps.pet 存在时自动注入对话 */
export const PET_PERFORM_TOOLS: Tool[] = [
  petCapabilitiesTool,
  petSayTool,
  petActTool,
  petPropTool,
  petStageTool,
  petPerformTool,
  petComfortTool,
  petConfigTool,
  petApproachTool,
];

/** 自动注入对话工具表（不覆盖显式白名单） */
export function injectPetTools(map: Map<string, Tool>): void {
  for (const tool of PET_PERFORM_TOOLS) {
    if (!map.has(tool.name)) map.set(tool.name, tool);
  }
}
