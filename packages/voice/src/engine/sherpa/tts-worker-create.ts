/** Worker TTS 引擎构造辅助（批次 24 从 tts-worker.ts 外提，守 260 行预警） */
import { Worker } from 'node:worker_threads';
import type { SherpaTtsOptions } from './tts-engine';
import { buildNativeTtsConfig } from './tts-native-config';
import { TTS_WORKER_SOURCE } from './tts-worker-source';
import {
  waitReady,
  type ReadyInfo,
  type TtsWorkerLike,
} from './tts-worker-support';

/** 首帧就绪等待上限：Kokoro 冷加载在低配机可达十余秒 */
const READY_TIMEOUT_MS = 30_000;

export interface WorkerTtsOptions extends SherpaTtsOptions {
  /** sherpa-onnx-node 的绝对入口，由 resolveSherpaModulePath 解析 */
  modulePath: string;
  /** 测试注入：替换真实 Worker 构造 */
  workerFactory?: (
    source: string,
    options: { eval: true; execArgv: string[]; workerData: unknown },
  ) => TtsWorkerLike;
}

export interface CreatedWorkerEngine {
  worker: TtsWorkerLike;
  ready: ReadyInfo;
  speakerId: number;
  speed: number;
}

export async function createWorkerEngine(options: WorkerTtsOptions): Promise<CreatedWorkerEngine> {
    const { config, spec, exists } = options;
    const fsExists =
      exists ??
      ((p: string) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('node:fs') as typeof import('node:fs');
        return fs.existsSync(p);
      });
    const built = buildNativeTtsConfig({ config, spec, ruleFsts: options.ruleFsts, exists: fsExists });

    const factory =
      options.workerFactory ??
      ((source, opts) => new Worker(source, opts) as unknown as TtsWorkerLike);
    const worker = factory(TTS_WORKER_SOURCE, {
      eval: true,
      // 强制清空：standalone 进程带 --require cipher 引导，继承会造成 worker 再跑一遍
      execArgv: [],
      workerData: { modulePath: options.modulePath, config: built.nativeConfig },
    });
    // 不阻止进程退出：worker 常驻但由引擎生命周期管理
    worker.unref();

    let ready: ReadyInfo;
    try {
      ready = await waitReady(worker, READY_TIMEOUT_MS);
    } catch (error) {
      // 就绪失败（超时/初始化 fatal）时 worker 可能仍在加载模型：
      // 不终止的话每次重试都会在进程里多留一个常驻线程与一份模型内存
      try {
        await worker.terminate();
      } catch {
        /* 已退出 */
      }
      throw error;
    }
    const speakerCount = ready.numSpeakers;
    const requested = config.speakerId ?? 0;
    const speakerId = requested < speakerCount ? requested : 0;
    if (requested !== speakerId) {
      console.warn(
        `[voice:tts] 请求 sid=${requested} 超出模型说话人数 ${speakerCount}，回落 sid=0`,
      );
    }
  return { worker, ready, speakerId, speed: config.speed ?? 1 };
}
