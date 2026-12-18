import { closeRunBrowserSession } from '@wbfm/core/computer';

/** v2.13 M5 / v7.10 R1-4：任务运行终态关闭隔离网页会话（走内部清理入口，失败吞错不阻断终态） */
export async function closeBrowserSession(runId: string): Promise<void> {
  try {
    await closeRunBrowserSession(runId);
  } catch {
    // 没有会话 / 非桌面端 / 内部清理不可用：无需清理
  }
}
