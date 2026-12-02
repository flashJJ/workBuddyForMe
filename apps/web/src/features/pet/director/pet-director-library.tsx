'use client';

import type { PetPerformanceProgram } from '@wbfm/shared/schemas';

export interface PetDirectorLibraryProps {
  programs: readonly PetPerformanceProgram[];
  loading: boolean;
  onLoad(program: PetPerformanceProgram): void;
  onRemove(id: string): void;
}

/** 旧节目可能没有 totalMs：末步 atMs 兜底 */
function durationSec(program: PetPerformanceProgram): string {
  const duration = program.totalMs ?? program.items[program.items.length - 1]?.atMs ?? 0;
  return (duration / 1000).toFixed(1);
}

/** 底部「她的小节目」库：装入 / 删除（与工具 programId 共用同一份数据） */
export function PetDirectorLibrary(props: PetDirectorLibraryProps) {
  return (
    <section className="mx-4 mb-4 rounded-md border bg-muted/20 p-2" data-testid="pet-director-programs">
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-[11px] font-medium text-muted-foreground">她的小节目</h4>
        <span className="text-[10px] text-muted-foreground">
          {props.loading ? '加载中…' : `${props.programs.length} 个`}
        </span>
      </div>
      {props.programs.length === 0 ? (
        <p className="py-2 text-[11px] text-muted-foreground">
          存下来的编排可以在这里复用，也能被 pet_perform(programId) 调起。
        </p>
      ) : (
        <ul className="max-h-28 space-y-1 overflow-y-auto">
          {props.programs.map((program) => (
            <li
              key={program.id}
              className="flex items-center gap-2 rounded border bg-ui-card px-2 py-1 text-[11px]"
              data-testid={`pet-director-program-${program.id}`}
            >
              <span className="min-w-0 flex-1 truncate">{program.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {program.items.length} 步 · {durationSec(program)}s
              </span>
              <button
                type="button"
                className="shrink-0 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => props.onLoad(program)}
              >
                装入
              </button>
              <button
                type="button"
                className="shrink-0 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={() => props.onRemove(program.id)}
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
