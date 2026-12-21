import { createCapabilityCenterService } from '@wbfm/core/capability-center';
import type { ServiceContainer } from '../container-types';
import { getVoiceRuntime } from '../voice/voice-runtime-singleton';

/**
 * v7.14：按请求装配能力中心服务（统一注入语音运行时信号/下载启动器）。
 * 就绪、傻瓜包应用、一键修复路由共用这一个入口，避免页面/路由各自拼装。
 */
export function getCapabilityCenter(services: ServiceContainer) {
  return createCapabilityCenterService(
    { db: services.db, cipher: services.cipher, audit: services.audit },
    {
      voiceSignals: async () => {
        const runtime = getVoiceRuntime();
        const files = await runtime.getModelStatus();
        return {
          localTtsReady:
            files.ttsModels.find((item) => item.model === files.activeTtsModel)?.ready ?? false,
          localAsrReady: files.asrReady,
          // 在线引擎（edge 免密钥 / tencent 凭据）时 files.ttsReady 表示在线就绪；本地引擎下该值不参与在线判定
          onlineTtsReady: files.ttsReady,
        };
      },
      voiceDownloadStarter: ({ kind, model }) => getVoiceRuntime().startDownload(kind, model),
    },
  );
}
