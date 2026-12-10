import { KnowledgePage } from '@/features/knowledge';

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const autoCreate = params?.new === '1';
  const kb = typeof params?.kb === 'string' ? params.kb : null;
  const doc = typeof params?.doc === 'string' ? params.doc : null;
  return <KnowledgePage autoCreate={autoCreate} initialKbId={kb} initialDocId={doc} />;
}
