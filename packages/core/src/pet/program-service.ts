/**
 * v6.3 M3b：她的小节目（编排缓存）服务。
 *
 * 节目量小（≤20 条）且是便利缓存，落在 meta KV 的单条 JSON 里，
 * 不新增表/不改 schema 版本；读取时逐条校验，坏数据直接跳过。
 */
import { randomUUID } from 'node:crypto';
import { getMeta, setMeta, type DatabaseInstance } from '@wbfm/database';
import {
  PET_PERFORMANCE_MAX_PROGRAMS,
  petPerformanceProgramInputSchema,
  petPerformanceProgramSchema,
  type PetPerformanceProgram,
  type PetPerformanceProgramInput,
} from '@wbfm/shared/schemas';

export const PET_PROGRAMS_META_KEY = 'pet.programs.v1';

interface StoredPrograms {
  version: 1;
  programs: PetPerformanceProgram[];
}

export class PetProgramLimitError extends Error {
  readonly code = 'program_limit';
  constructor() {
    super(`最多保存 ${PET_PERFORMANCE_MAX_PROGRAMS} 个小节目，请先删除旧节目`);
    this.name = 'PetProgramLimitError';
  }
}

export interface PetProgramStore {
  list(): PetPerformanceProgram[];
  get(id: string): PetPerformanceProgram | null;
}

export interface PetProgramService extends PetProgramStore {
  save(input: PetPerformanceProgramInput): PetPerformanceProgram;
  remove(id: string): boolean;
}

export interface PetProgramServiceOptions {
  db: DatabaseInstance;
  now?: () => number;
  createId?: () => string;
}

export function createPetProgramService(options: PetProgramServiceOptions): PetProgramService {
  const now = options.now ?? Date.now;
  const createId = options.createId ?? (() => `pp_${randomUUID().slice(0, 8)}`);

  const readAll = (): PetPerformanceProgram[] => {
    const raw = getMeta(options.db, PET_PROGRAMS_META_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as Partial<StoredPrograms>;
      if (!Array.isArray(parsed.programs)) return [];
      return parsed.programs
        .map((item) => petPerformanceProgramSchema.safeParse(item))
        .filter((item): item is { success: true; data: PetPerformanceProgram } => item.success)
        .map((item) => item.data)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    } catch {
      return [];
    }
  };

  const writeAll = (programs: PetPerformanceProgram[]): void => {
    const payload: StoredPrograms = { version: 1, programs };
    setMeta(options.db, PET_PROGRAMS_META_KEY, JSON.stringify(payload));
  };

  return {
    list: readAll,
    get(id) {
      return readAll().find((item) => item.id === id) ?? null;
    },
    save(raw) {
      const input = petPerformanceProgramInputSchema.parse(raw);
      const programs = readAll();
      const existing = programs.find((item) => item.name === input.name);
      if (!existing && programs.length >= PET_PERFORMANCE_MAX_PROGRAMS) {
        throw new PetProgramLimitError();
      }
      const at = now();
      const program: PetPerformanceProgram = {
        id: existing?.id ?? createId(),
        name: input.name,
        items: input.items,
        ...(input.totalMs !== undefined ? { totalMs: input.totalMs } : {}),
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      };
      const next = existing
        ? programs.map((item) => (item.id === existing.id ? program : item))
        : [...programs, program];
      writeAll(next);
      return program;
    },
    remove(id) {
      const programs = readAll();
      const next = programs.filter((item) => item.id !== id);
      if (next.length === programs.length) return false;
      writeAll(next);
      return true;
    },
  };
}
