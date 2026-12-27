import { createObservationAnalyzer } from '@wbfm/core/observation';
import { getServices } from '@/lib/server/container';
import { createObservationAnalyzeHandler } from '@/lib/server/internal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v7.67 M2：内部观察分析端点（仅 desktop main 持内部凭证调用；不走 assertToken） */
const handleObservationAnalyze = createObservationAnalyzeHandler({
  getAnalyzer: () => {
    const services = getServices();
    return createObservationAnalyzer({ db: services.db, cipher: services.cipher });
  },
});

export const POST = handleObservationAnalyze;
// 非 POST 也必须由内部守卫返回统一 405 method_not_allowed（no-store）
export const GET = handleObservationAnalyze;
export const PUT = handleObservationAnalyze;
export const PATCH = handleObservationAnalyze;
export const DELETE = handleObservationAnalyze;
