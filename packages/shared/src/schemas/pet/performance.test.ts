import { describe, expect, it } from 'vitest';
import { PET_SAY_MAX_LENGTH } from '../pet-mcp';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  checkPerformanceBudget,
  estimatePerformanceActionMs,
  petPerformanceCommandSchema,
  petPerformanceReceiptSchema,
  petPerformanceRequestSchema,
  sequenceDirectiveDurationMs,
  type PetSequenceDirective,
} from './performance';

function sequenceCommand() {
  return {
    kind: 'sequence',
    items: [
      { atMs: 0, directive: { kind: 'move', to: { slot: 'center' }, facing: 'camera', durationMs: 1_200 } },
      { atMs: 1_200, directive: { kind: 'prop', prop: 'teacup', action: 'place', slot: 'center' } },
      { atMs: 1_800, directive: { kind: 'say', text: '茶放这儿了', durationMs: 2_400 } },
    ],
  };
}

describe('v6.3 M0：表演指令契约', () => {
  it('接受「走位 + 放杯 + 台词」的 3 步 sequence', () => {
    const command = petPerformanceCommandSchema.parse(sequenceCommand());
    expect(command.kind).toBe('sequence');
    if (command.kind !== 'sequence') throw new Error('unreachable');
    expect(sequenceDirectiveDurationMs(command)).toBe(4_200);
    expect(petPerformanceRequestSchema.parse({ requestId: 'req-1', command })).toBeTruthy();
  });

  it('say 上限与 Pet MCP 同一口径', () => {
    expect(PET_PERFORMANCE_SAY_MAX_CHARS).toBe(PET_SAY_MAX_LENGTH);
    expect(
      petPerformanceCommandSchema.safeParse({ kind: 'say', text: '字'.repeat(PET_SAY_MAX_LENGTH) })
        .success,
    ).toBe(true);
    expect(
      petPerformanceCommandSchema.safeParse({ kind: 'say', text: '字'.repeat(PET_SAY_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it('strict：未知字段与未知指令都被拒绝', () => {
    expect(
      petPerformanceCommandSchema.safeParse({ kind: 'say', text: '你好', volume: 1 }).success,
    ).toBe(false);
    expect(petPerformanceCommandSchema.safeParse({ kind: 'dance' }).success).toBe(false);
  });

  it('sequence：atMs 严格递增、步数上限、总时长上限', () => {
    const base = sequenceCommand();
    const unordered = {
      kind: 'sequence',
      items: [base.items[1], base.items[0], base.items[2]],
    };
    expect(petPerformanceCommandSchema.safeParse(unordered).success).toBe(false);

    const tooMany = {
      kind: 'sequence',
      items: Array.from({ length: PET_PERFORMANCE_MAX_SEQUENCE_ITEMS + 1 }, (_, index) => ({
        atMs: index * 100,
        directive: { kind: 'lighting', preset: 'warm' },
      })),
    };
    expect(petPerformanceCommandSchema.safeParse(tooMany).success).toBe(false);

    const tooLate = {
      kind: 'sequence',
      items: [{ atMs: PET_PERFORMANCE_MAX_SEQUENCE_MS + 1, directive: { kind: 'pose', id: 'pose.idle' } }],
    };
    expect(petPerformanceCommandSchema.safeParse(tooLate).success).toBe(false);

    const totalTooShort = { ...sequenceCommand(), totalMs: 1_000 };
    expect(petPerformanceCommandSchema.safeParse(totalTooShort).success).toBe(false);
  });

  it('回执：状态、ok 与 reason 必须一致，时间不能倒挂', () => {
    const base = { requestId: 'req-1', startedAt: 10, finishedAt: 20 };
    expect(
      petPerformanceReceiptSchema.safeParse({ ...base, status: 'completed', ok: true }).success,
    ).toBe(true);
    expect(
      petPerformanceReceiptSchema.safeParse({
        ...base,
        status: 'completed',
        ok: true,
        reason: 'busy',
      }).success,
    ).toBe(false);
    expect(
      petPerformanceReceiptSchema.safeParse({ ...base, status: 'rejected', ok: false }).success,
    ).toBe(false);
    expect(
      petPerformanceReceiptSchema.safeParse({
        ...base,
        status: 'rejected',
        ok: false,
        reason: 'dnd',
      }).success,
    ).toBe(true);
    expect(
      petPerformanceReceiptSchema.safeParse({
        requestId: 'req-1',
        status: 'aborted',
        ok: false,
        reason: 'sleeping',
        startedAt: 20,
        finishedAt: 10,
      }).success,
    ).toBe(false);
  });

  it('v6.4 M0：场戏跳过诊断 skipped 可选且严格', () => {
    const base = { requestId: 'req-skip', startedAt: 10, finishedAt: 20, status: 'completed', ok: true };
    expect(
      petPerformanceReceiptSchema.safeParse({
        ...base,
        skipped: { kinds: ['look', 'sound'], actors: ['actor:feibi'] },
      }).success,
    ).toBe(true);
    expect(
      petPerformanceReceiptSchema.safeParse({ ...base, skipped: { kinds: [], actors: [] } }).success,
    ).toBe(true);
    expect(
      petPerformanceReceiptSchema.safeParse({
        ...base,
        skipped: { kinds: ['look'], actors: [], extra: true },
      }).success,
    ).toBe(false);
    expect(
      petPerformanceReceiptSchema.safeParse({
        ...base,
        skipped: { kinds: Array.from({ length: 17 }, () => 'look'), actors: [] },
      }).success,
    ).toBe(false);
  });
});

describe('v6.3 M0：表演预算', () => {
  it('动作时长估算：say 按字数夹在 1s–30s，动作查表兜底', () => {
    const short = petPerformanceCommandSchema.parse({ kind: 'say', text: '嗯' });
    const long = petPerformanceCommandSchema.parse({ kind: 'say', text: '字'.repeat(300) });
    if (short.kind !== 'say' || long.kind !== 'say') throw new Error('unreachable');
    expect(estimatePerformanceActionMs(short)).toBe(1_000);
    expect(estimatePerformanceActionMs(long)).toBe(30_000);

    const motion = petPerformanceCommandSchema.parse({ kind: 'motion', id: 'motion.wave' });
    if (motion.kind !== 'motion') throw new Error('unreachable');
    expect(estimatePerformanceActionMs(motion)).toBe(2_000);
    expect(estimatePerformanceActionMs(motion, { motionMs: () => 3_000 })).toBe(3_000);
  });

  it('超出 120s 的 sequence 判定 budget_exceeded，显式 totalMs 可收敛', () => {
    const loose = petPerformanceCommandSchema.parse({
      kind: 'sequence',
      items: [
        {
          atMs: PET_PERFORMANCE_MAX_SEQUENCE_MS - 1_000,
          directive: { kind: 'say', text: '好久不见', durationMs: 30_000 },
        },
      ],
    }) as PetSequenceDirective;
    expect(checkPerformanceBudget(loose)).toMatchObject({ reason: 'budget_exceeded' });
    expect(
      checkPerformanceBudget({ ...loose, totalMs: PET_PERFORMANCE_MAX_SEQUENCE_MS }),
    ).toBeNull();
  });

  it('单条指令不受 sequence 预算约束', () => {
    const move = petPerformanceCommandSchema.parse({
      kind: 'move',
      to: { x: 0, z: 0 },
      durationMs: 3_000,
    });
    expect(checkPerformanceBudget(move)).toBeNull();
  });

  it('sit/stand 使用独立时长估算，避免时间轴过早截断下一步', () => {
    const sit = petPerformanceCommandSchema.parse({ kind: 'prop', prop: 'chair', action: 'sit' });
    const stand = petPerformanceCommandSchema.parse({ kind: 'prop', prop: 'chair', action: 'stand' });
    if (sit.kind !== 'prop' || stand.kind !== 'prop') throw new Error('unreachable');
    expect(estimatePerformanceActionMs(sit)).toBe(10_000);
    expect(estimatePerformanceActionMs(stand)).toBe(1_500);
  });
});
