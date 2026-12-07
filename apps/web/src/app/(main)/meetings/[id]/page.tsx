'use client';

import * as React from 'react';
import { useParams } from 'next/navigation';
import { MeetingRoom } from '@/features/meetings/room';

export default function Page() {
  const params = useParams<{ id: string }>();
  const [id, setId] = React.useState<string | null>(null);
  const [source, setSource] = React.useState<{ memoryId: string; seq: number | null } | null>(null);
  React.useEffect(() => {
    setId(params.id ?? null);
    const query = new URLSearchParams(window.location.search);
    const memoryId = query.get('memory');
    const rawSeq = Number(query.get('message'));
    setSource(memoryId ? {
      memoryId,
      seq: Number.isInteger(rawSeq) && rawSeq > 0 ? rawSeq : null,
    } : null);
  }, [params.id]);
  if (!id) return null;
  return <MeetingRoom meetingId={id} sourceHighlight={source} />;
}
