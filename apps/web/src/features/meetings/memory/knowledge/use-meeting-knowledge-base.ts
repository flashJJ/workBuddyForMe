'use client';

import * as React from 'react';
import type { MeetingKnowledgeGrant } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { apiGet } from '@/lib/api/client';

/** 当前授权只用于同版本来源链接；历史引用不能借新库定位旧文档。 */
export function useMeetingKnowledgeBaseId(meetingId: string): MeetingKnowledgeGrant | null {
  const [grant, setGrant] = React.useState<MeetingKnowledgeGrant | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = () => {
      void apiGet<MeetingKnowledgeGrant>(API.meetingKnowledgeGrant(meetingId)).then((next) => {
        if (alive) setGrant(next);
      }).catch(() => { if (alive) setGrant(null); });
    };
    read();
    window.addEventListener('meeting-knowledge-changed', read);
    return () => { alive = false; window.removeEventListener('meeting-knowledge-changed', read); };
  }, [meetingId]);
  return grant;
}
