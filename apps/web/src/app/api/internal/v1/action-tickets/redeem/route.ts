import { handleActionTicketRedeem } from '@/lib/server/internal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v7.10 Task 0：core 内部核销端点（仅 desktop main 持内部凭证调用；不走 assertToken） */
export const POST = handleActionTicketRedeem;
// 非 POST 也必须由内部守卫返回统一 405 method_not_allowed（no-store）
export const GET = handleActionTicketRedeem;
export const PUT = handleActionTicketRedeem;
export const PATCH = handleActionTicketRedeem;
export const DELETE = handleActionTicketRedeem;
