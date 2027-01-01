/**
 * v7.70 REL-03：托管服务优雅关闭握手（仅 desktop main 持内部凭证调用）。
 *
 * Windows 上 taskkill /F 会跳过所有收尾；主进程改为先 POST 本端点：
 * 停止定时器/流程监听、断开 MCP 子进程、关闭 SQLite（WAL checkpoint），再退出。
 * 主进程等待子进程自行退出，超时才回退到树杀。启动收敛负责兜底在途回合留下的中间态。
 */
import { closeDatabase } from '@wbfm/database';
import { getInternalControlToken } from '@wbfm/core/computer';
import { resetCompileQueueServiceForTest } from '@wbfm/core/knowledge';
import { getServices } from '../container';
import { stopServerScheduler } from '../server-scheduler';
import { resetVoiceRuntime } from '../voice/voice-runtime-singleton';
import { guardInternalRequest, internalJson } from './internal-route';

let shuttingDown = false;

async function disposeRuntime(): Promise<void> {
  try {
    stopServerScheduler();
  } catch (error) {
    console.warn('[shutdown] 停止调度器失败', error);
  }
  resetVoiceRuntime();
  resetCompileQueueServiceForTest();
  try {
    const services = getServices();
    try { services.flowSchedules.scheduler.dispose(); } catch { /* 可选的流程调度器 */ }
    try { services.flowTriggers.watcher.dispose(); } catch { /* 可选的文件监听 */ }
    try { services.flowRunner.dispose(); } catch { /* 可选的工作流运行器 */ }
    try { services.flowReliability?.dispose(); } catch { /* 可选的重试/清理定时器 */ }
    try {
      await services.mcp.disconnectAll();
    } catch (error) {
      console.warn('[shutdown] 断开 MCP 失败', error);
    }
    try {
      services.db.close();
    } catch (error) {
      console.warn('[shutdown] 关闭数据库失败', error);
    }
  } catch (error) {
    console.warn('[shutdown] 读取服务容器失败', error);
  }
  try {
    closeDatabase();
  } catch {
    // 单例可能已在上面随容器关闭
  }
}

export type ShutdownHandler = (request: Request) => Promise<Response>;

export function createShutdownHandler(options: {
  getExpectedToken?: () => string | null;
  dispose?: () => Promise<void>;
  exit?: (code: number) => void;
} = {}): ShutdownHandler {
  const getExpectedToken = options.getExpectedToken ?? getInternalControlToken;
  const dispose = options.dispose ?? disposeRuntime;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  return async (request: Request): Promise<Response> => {
    const guarded = await guardInternalRequest(request, getExpectedToken(), { maxBodyBytes: 4096 });
    if (!guarded.ok) return guarded.response;
    if (shuttingDown) return internalJson(202, { accepted: true });
    shuttingDown = true;
    // 先让 202 响应写出，再开始清理；清理失败也必须退出，不能让主进程空等到强杀。
    setTimeout(() => {
      void dispose().catch((error) => console.warn('[shutdown] 清理失败', error)).finally(() => exit(0));
    }, 25);
    return internalJson(202, { accepted: true });
  };
}
