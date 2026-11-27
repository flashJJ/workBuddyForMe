import type { Metadata } from 'next';
import { forbidden, notFound } from 'next/navigation';
import { resolvePetObsAccess } from '@/lib/server/pet';
import { PetObsStage } from '@/features/pet';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  searchParams: Promise<{ token?: string }>;
}

/**
 * /pet/obs：OBS 透明只读源（v5.7）。
 * 服务端校验独立 token；不读取登录态、不注入 pet bridge。
 */
export default async function PetObsPage({ searchParams }: Props) {
  const { token } = await searchParams;
  const access = resolvePetObsAccess(token);
  if (access.status === 'not_found') notFound();
  if (access.status === 'forbidden') forbidden();
  return <PetObsStage modelId={access.modelId} />;
}
