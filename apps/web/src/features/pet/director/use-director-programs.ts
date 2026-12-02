'use client';

import * as React from 'react';
import type {
  PetPerformanceProgram,
  PetPerformanceProgramInput,
} from '@wbfm/shared/schemas';
import { apiGet, apiPost, apiSend } from '@/lib/api/client';

export interface DirectorProgramsState {
  programs: PetPerformanceProgram[];
  loading: boolean;
  saving: boolean;
  save(input: PetPerformanceProgramInput): Promise<PetPerformanceProgram>;
  remove(id: string): Promise<void>;
  refresh(): Promise<void>;
}

/** 她的小节目：列表/保存/删除（列表只在面板打开时拉取） */
export function useDirectorPrograms(open: boolean): DirectorProgramsState {
  const [programs, setPrograms] = React.useState<PetPerformanceProgram[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiGet<{ programs: PetPerformanceProgram[] }>('/api/pet/programs');
      setPrograms(result.programs);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void refresh().catch(() => undefined);
  }, [open, refresh]);

  const save = React.useCallback(async (input: PetPerformanceProgramInput) => {
    setSaving(true);
    try {
      const result = await apiPost<{ program: PetPerformanceProgram }>('/api/pet/programs', input);
      setPrograms((prev) => [
        result.program,
        ...prev.filter((item) => item.id !== result.program.id),
      ]);
      return result.program;
    } finally {
      setSaving(false);
    }
  }, []);

  const remove = React.useCallback(async (id: string) => {
    await apiSend('DELETE', `/api/pet/programs/${encodeURIComponent(id)}`);
    setPrograms((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return { programs, loading, saving, save, remove, refresh };
}
