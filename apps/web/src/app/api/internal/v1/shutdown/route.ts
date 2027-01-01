import { createShutdownHandler } from '@/lib/server/internal/shutdown';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v7.70 REL-03：desktop main 退出前调用的优雅关闭端点（仅内部凭证） */
export const POST = createShutdownHandler();
