import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface SeedBundledVoiceModelsInput {
  /** 打包态 process.resourcesPath（extraResources 挂载根） */
  resourcesPath?: string;
  /** 托管数据根（voice 模型落 <dataRoot>/models/voice） */
  dataRoot: string;
  isPackaged: boolean;
  warn?: (message: string) => void;
}

export interface SeedBundledVoiceModelsResult {
  /** 本次释放到用户数据目录的模型目录名 */
  seeded: string[];
}

/**
 * v7.14 形态 A：安装器内置本地语音模型（Melo TTS + ASR）。
 * 启动时把 `resources/voice-models/<modelId>` 复制到 `<dataRoot>/models/voice`；
 * 已存在的模型目录不覆盖（尊重用户下载/更新结果）；失败只告警不阻断启动。
 */
export function seedBundledVoiceModels(
  input: SeedBundledVoiceModelsInput,
): SeedBundledVoiceModelsResult {
  const warn = input.warn ?? ((message: string) => console.warn(message));
  if (!input.isPackaged || !input.resourcesPath) return { seeded: [] };
  const sourceRoot = join(input.resourcesPath, 'voice-models');
  if (!existsSync(sourceRoot)) return { seeded: [] };
  const targetRoot = join(input.dataRoot, 'models', 'voice');
  const seeded: string[] = [];
  try {
    mkdirSync(targetRoot, { recursive: true });
    for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const source = join(sourceRoot, entry.name);
      const target = join(targetRoot, entry.name);
      if (existsSync(target)) continue;
      cpSync(source, target, { recursive: true });
      seeded.push(entry.name);
    }
  } catch (error) {
    warn(`[voice-models] 复制内置语音模型失败（不阻断启动）：${(error as Error).message}`);
  }
  return { seeded };
}

/** 应用启动接线：执行释放并在有新增模型时打印一行日志（保持入口文件行数受控） */
export function seedBundledVoiceModelsForApp(input: SeedBundledVoiceModelsInput): void {
  const result = seedBundledVoiceModels(input);
  if (result.seeded.length > 0) {
    console.info(`[wbfm] 已释放内置语音模型：${result.seeded.join(', ')}`);
  }
}
