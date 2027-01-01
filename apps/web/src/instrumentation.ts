/**
 * Next 服务启动钩子：预热本地 TTS 引擎。
 *
 * 合成已挪进 worker 线程，但冷启动仍要加载模型（Kokoro 数百 MB）；不预热时
 * 第一句朗读会额外背一次加载耗时。模型未下载时 prewarmTts 自行跳过。
 *
 * 仅 Node runtime 执行；排障/低内存机器可用 WBFM_DISABLE_VOICE_PREWARM=1 关闭。
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  // v7.10 Task 0：内部核销凭证在启动阶段读入闭包后立即删除 env（早于任何请求处理）
  const { captureInternalControlTokenFromEnv } = await import('@wbfm/core/computer');
  captureInternalControlTokenFromEnv();

  // v6.0：每日剧场心跳由 ensureServerScheduler 在服务端常驻调度中注册（见 lib/server/server-scheduler.ts），
  // 不在这里 import container：instrumentation 会被 Edge 编译，原生依赖无法打包。

  // ARC-08：运行时开关走 @wbfm/config（Edge 编译安全：Node runtime 判定后才动态加载）
  const { isEnvFlagOn } = await import('@wbfm/config');
  if (isEnvFlagOn('disableVoicePrewarm')) return;

  // 故意不 await：预热是纯优化，不能拖慢服务启动，失败也不影响任何接口
  void (async () => {
    const { getVoiceRuntime } = await import('@/lib/server/voice/voice-runtime-singleton');
    await getVoiceRuntime().prewarmTts();
  })().catch((error: unknown) => {
    console.warn('[voice:tts] 启动预热异常：', (error as Error).message);
  });
}
