/**
 * v6.3 M3：桌宠表演桥（web 侧）。
 *
 * 能力清单继续由真实注册表构建；执行走 Pet MCP 同一条桌面控制通道，
 * core 的内部工具与 MCP 工具因此共用同一份清单与同一个执行器。
 */
import type { DatabaseInstance } from '@wbfm/database';
import { createPetChannelClient, type PetProgramStore } from '@wbfm/core/pet';
import type { PetToolBridge } from '@wbfm/core/tools';
import { PET_PERFORM_REQUEST_TIMEOUT_MS } from '@wbfm/shared/pet';
import type { PetPerformanceCommand, PetPerformanceReceipt } from '@wbfm/shared/schemas';
import { createPetConfigBridge } from './config-bridge';
import { getCurrentPetCapabilityManifest, type MotionManifestSource } from './server-manifest';

export function createPetPerformanceBridge(options: {
  programs?: PetProgramStore;
  motions: MotionManifestSource;
  /** 真机修复：传入后注入 pet_comfort / pet_config 配置桥（需要数据库读写语音设置域） */
  db?: DatabaseInstance;
}): PetToolBridge {
  // 长序列表演可达 120s（v7.13），不能沿用控制通道默认的 10s 超时
  const client = createPetChannelClient({ timeoutMs: PET_PERFORM_REQUEST_TIMEOUT_MS });
  const config = options.db
    ? createPetConfigBridge(options.db, async (comfort) => {
        await client.command({ action: 'comfort', ...comfort });
      })
    : null;
  return {
    capabilities: () => getCurrentPetCapabilityManifest({ motions: options.motions }),
    async perform(
      command: PetPerformanceCommand,
      signal?: AbortSignal,
    ): Promise<PetPerformanceReceipt> {
      const response = await client.command({ action: 'perform', command }, signal);
      if (!response.receipt) {
        throw new Error('桌面端未返回表演回执（版本不匹配？）');
      }
      return response.receipt;
    },
    async stop(): Promise<void> {
      await client.command({ action: 'stop' });
    },
    async approach(input, signal): Promise<{ ok: boolean; open?: boolean; modelId?: string }> {
      const response = await client.command({ action: 'approach', target: input }, signal);
      return { ok: response.ok, open: response.open, modelId: response.modelId };
    },
    ...(options.programs ? { programs: options.programs } : {}),
    ...(config ? { config } : {}),
  };
}
