'use client';

import { apiGet } from '@/lib/api/client';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';

export interface SelfRelationshipAvatarView {
  selfKey: string;
  current: boolean;
  level: number;
  highestLevelEver: number;
  intimacy: number;
  trust: number;
  milestones: number;
  updatedAt: string | null;
  userAvatarName: string | null;
}

export interface SelfRelationshipAvatarsResponse {
  currentSelfKey: string;
  avatars: SelfRelationshipAvatarView[];
}

/** v5.16：各形象关系概览（只读；当前形象高亮） */
export function useSelfRelationshipAvatars(enabled = true) {
  return useVisibleQuery({
    queryKey: ['self-relationship-avatars'],
    queryFn: () =>
      apiGet<SelfRelationshipAvatarsResponse>('/api/self/relationship/avatars'),
    enabled,
    staleTime: 15_000,
  });
}
