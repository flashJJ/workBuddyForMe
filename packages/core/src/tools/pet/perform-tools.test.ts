import { describe, expect, it, vi } from 'vitest';
import {
  buildPetCapabilityManifest,
  PET_PERFORMANCE_MAX_CALLS_PER_TURN,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  type PetPerformanceCommand,
  type PetPerformanceReceipt,
} from '@wbfm/shared/schemas';
import type { ToolContext } from '../types';
import {
  petActTool,
  petCapabilitiesTool,
  petPerformTool,
  petSayTool,
} from './perform-tools';

const MANIFEST = buildPetCapabilityManifest({
  motions: [{ id: 'motion.wave', durationMs: 2_000 }],
  poses: ['pose.bow'],
  props: [{ id: 'teacup', kind: 'hand' }],
  scenes: [],
  stage: {
    camera: ['wide'],
    lighting: ['warm'],
    slots: ['center'],
    defaultMoveDurationMs: 1_200,
  },
});

const RECEIPT: PetPerformanceReceipt = {
  requestId: 'tool-1',
  status: 'completed',
  ok: true,
  startedAt: 1_000,
  finishedAt: 1_500,
};

const PROGRAM = {
  id: 'pp_tea',
  name: '端茶',
  items: [
    { atMs: 0, directive: { kind: 'move' as const, to: { slot: 'center' } } },
    { atMs: 1_200, directive: { kind: 'say' as const, text: '你的茶' } },
  ],
  totalMs: 4_000,
  createdAt: 1,
  updatedAt: 2,
};

function context(receipt: PetPerformanceReceipt = RECEIPT, programs = [PROGRAM]) {
  const perform = vi.fn(async (_command: PetPerformanceCommand) => receipt);
  const ctx: ToolContext = {
    knowledgeBaseIds: [],
    retrieve: async () => [],
    pet: {
      capabilities: () => MANIFEST,
      perform,
      programs: {
        list: () => programs,
        get: (id: string) => programs.find((item) => item.id === id) ?? null,
      },
      budget: { calls: 0, sequences: 0 },
    },
  };
  return { ctx, perform };
}

describe('v6.3 M3：桌宠内部工具', () => {
  it('pet_capabilities 返回清单，不占表演配额', async () => {
    const { ctx } = context();
    const result = await petCapabilitiesTool.run({ kind: 'motions' }, ctx);
    expect(result.ok).toBe(true);
    expect(JSON.parse(result.output)).toMatchObject({ digest: MANIFEST.digest });
    expect(ctx.pet!.budget.calls).toBe(0);
  });

  it('支持异步 capability provider，不把 Promise 当清单', async () => {
    const { ctx } = context();
    ctx.pet!.capabilities = async () => MANIFEST;
    const result = await petCapabilitiesTool.run({ kind: 'motions' }, ctx);
    expect(result.ok).toBe(true);
    expect(JSON.parse(result.output)).toMatchObject({ digest: MANIFEST.digest });
  });

  it('pet_say / pet_act 转成指令并执行', async () => {
    const { ctx, perform } = context();
    await petSayTool.run({ text: '你好' }, ctx);
    expect(perform.mock.calls.at(-1)?.[0]).toEqual({ kind: 'say', text: '你好' });

    await petActTool.run({ kind: 'motion', id: 'motion.wave' }, ctx);
    expect(perform.mock.calls.at(-1)?.[0]).toEqual({ kind: 'motion', id: 'motion.wave' });
  });

  it('pet_perform 支持 sceneId 播放内置场戏', async () => {
    const { ctx, perform } = context();
    const result = await petPerformTool.run({ sceneId: 'moment.bow' }, ctx);
    expect(result.ok).toBe(true);
    expect(perform.mock.calls.at(-1)?.[0]).toEqual({ kind: 'scene', sceneId: 'moment.bow' });
  });

  it('回执被拒绝时工具 ok=false 并透出原因', async () => {
    const rejected: PetPerformanceReceipt = {
      ...RECEIPT,
      status: 'rejected',
      ok: false,
      reason: 'unknown_capability',
    };
    const { ctx } = context(rejected);
    const result = await petActTool.run({ kind: 'pose', id: 'pose.none' }, ctx);
    expect(result.ok).toBe(false);
    expect(JSON.parse(result.output)).toMatchObject({ reason: 'unknown_capability' });
  });

  it('每轮最多 24 次表演调用', async () => {
    const { ctx, perform } = context();
    for (let index = 0; index < PET_PERFORMANCE_MAX_CALLS_PER_TURN; index += 1) {
      expect((await petSayTool.run({ text: `第${index}次` }, ctx)).ok).toBe(true);
    }
    const over = await petSayTool.run({ text: '超限' }, ctx);
    expect(over.ok).toBe(false);
    expect(over.output).toContain('上限');
    expect(perform).toHaveBeenCalledTimes(PET_PERFORMANCE_MAX_CALLS_PER_TURN);
  });

  it('每轮最多 5 段 sequence；超预算在执行前拒绝', async () => {
    const { ctx, perform } = context();
    const sequence = { items: [{ atMs: 0, directive: { kind: 'say', text: '开演' } }] };
    for (let index = 0; index < 5; index += 1) {
      expect((await petPerformTool.run(sequence, ctx)).ok).toBe(true);
    }
    const sixth = await petPerformTool.run(sequence, ctx);
    expect(sixth.ok).toBe(false);
    expect(sixth.output).toContain('sequence');

    const over = await petPerformTool.run(
      {
        items: [
          {
            atMs: PET_PERFORMANCE_MAX_SEQUENCE_MS,
            directive: { kind: 'say', text: '好', durationMs: 30_000 },
          },
        ],
      },
      ctx,
    );
    expect(over.ok).toBe(false);
    expect(over.output).toContain('budget_exceeded');
    expect(perform).toHaveBeenCalledTimes(5);
  });

  it('v6.3 M3b：programId 复用节目，缺失时给候选', async () => {
    const { ctx, perform } = context();
    const result = await petPerformTool.run({ programId: 'pp_tea' }, ctx);
    expect(result.ok).toBe(true);
    expect(JSON.parse(result.output)).toMatchObject({
      program: { id: 'pp_tea', name: '端茶' },
    });
    expect(perform.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'sequence',
      items: PROGRAM.items,
      totalMs: 4_000,
    });

    const missing = await petPerformTool.run({ programId: 'pp_te' }, ctx);
    expect(missing.ok).toBe(false);
    const body = JSON.parse(missing.output) as {
      reason: string;
      suggestions: Array<{ candidates: string[] }>;
    };
    expect(body.reason).toBe('unknown_capability');
    expect(body.suggestions[0]?.candidates).toContain('端茶');
  });

  it('v6.3 M3b：未知能力回执补最接近的候选', async () => {
    const rejected: PetPerformanceReceipt = {
      ...RECEIPT,
      status: 'rejected',
      ok: false,
      reason: 'unknown_capability',
      missing: [{ kind: 'motion', id: 'motion.wav' }],
    };
    const { ctx } = context(rejected);
    const result = await petActTool.run({ kind: 'motion', id: 'motion.wav' }, ctx);
    expect(result.ok).toBe(false);
    const body = JSON.parse(result.output) as {
      missing: unknown[];
      suggestions: Array<{ kind: string; candidates: string[] }>;
    };
    expect(body.missing).toHaveLength(1);
    expect(body.suggestions[0]).toMatchObject({ kind: 'motion' });
    expect(body.suggestions[0]?.candidates[0]).toBe('motion.wave');
  });

  it('v6.3 M3b：能力清单可枚举节目', async () => {
    const { ctx } = context();
    const result = await petCapabilitiesTool.run({ kind: 'programs' }, ctx);
    expect(result.ok).toBe(true);
    const body = JSON.parse(result.output) as { items: Array<{ id: string }> };
    expect(body.items[0]?.id).toBe('pp_tea');
  });

  it('未接线时明确不可用', async () => {
    const ctx: ToolContext = { knowledgeBaseIds: [], retrieve: async () => [] };
    const result = await petCapabilitiesTool.run({}, ctx);
    expect(result.ok).toBe(false);
    expect(result.summary).toContain('不可用');
  });
});
