import { describe, expect, it } from 'vitest';
import {
  PET_PERFORMANCE_MAX_PROGRAMS,
  PET_PROGRAM_NAME_MAX_CHARS,
  petPerformanceProgramInputSchema,
  petPerformanceProgramSchema,
} from './program';
import { PET_PERFORMANCE_MAX_SEQUENCE_ITEMS } from './constants';

const ITEMS = [
  { atMs: 0, directive: { kind: 'say' as const, text: '来了' } },
  { atMs: 1_200, directive: { kind: 'move' as const, to: { slot: 'center' } } },
];

describe('v6.3 M3b：她的小节目', () => {
  it('合法节目通过校验', () => {
    const input = petPerformanceProgramInputSchema.parse({ name: '端茶', items: ITEMS, totalMs: 4_000 });
    expect(input.items).toHaveLength(2);
    expect(
      petPerformanceProgramSchema.safeParse({
        id: 'p1',
        ...input,
        createdAt: 1,
        updatedAt: 2,
      }).success,
    ).toBe(true);
    expect(PET_PERFORMANCE_MAX_PROGRAMS).toBe(100);
  });

  it('名称超长 / 空条目 / 超过 40 步时拒绝', () => {
    expect(
      petPerformanceProgramInputSchema.safeParse({
        name: 'x'.repeat(PET_PROGRAM_NAME_MAX_CHARS + 1),
        items: ITEMS,
      }).success,
    ).toBe(false);
    expect(petPerformanceProgramInputSchema.safeParse({ name: '空', items: [] }).success).toBe(
      false,
    );
    const tooMany = Array.from({ length: PET_PERFORMANCE_MAX_SEQUENCE_ITEMS + 1 }, (_, index) => ({
      atMs: index * 100,
      directive: { kind: 'expression' as const, tag: 'joy' as const },
    }));
    expect(petPerformanceProgramInputSchema.safeParse({ name: '多', items: tooMany }).success).toBe(
      false,
    );
  });

  it('atMs 必须严格递增', () => {
    expect(
      petPerformanceProgramInputSchema.safeParse({
        name: '乱序',
        items: [
          { atMs: 500, directive: { kind: 'say', text: 'a' } },
          { atMs: 500, directive: { kind: 'say', text: 'b' } },
        ],
      }).success,
    ).toBe(false);
  });
});
