import { createObservationClearHandler } from '@/lib/server/internal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v7.67 M3：内部清理短 TTL 场景 store 端点（仅 desktop main 持内部凭证调用） */
const handleObservationClear = createObservationClearHandler();

export const POST = handleObservationClear;
export const GET = handleObservationClear;
export const PUT = handleObservationClear;
export const PATCH = handleObservationClear;
export const DELETE = handleObservationClear;
