/** 微软 Edge 朗读传输层：WSS 地址、连接创建与注入选项类型（从 edge-tts-engine.ts 外提） */
import { randomUUID } from 'node:crypto';
import type { TtsResult } from '@wbfm/voice';
import type { EdgeStreamDecoder } from './edge-tts-decode';
import {
  EDGE_SEC_MS_GEC_VERSION,
  EDGE_TRUSTED_CLIENT_TOKEN,
  generateEdgeSecMsGec,
} from './edge-tts-token';

const WSS_ENDPOINT =
  'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';

/** 只依赖用到的 ws 事件，便于单测注入假 socket */
export interface EdgeSocket {
  on(event: 'open', listener: () => void): void;
  on(event: 'message', listener: (data: Buffer, isBinary: boolean) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'close', listener: (code: number, reason: Buffer) => void): void;
  send(data: string): void;
  close(): void;
}

export type EdgeSocketFactory = (url: string) => EdgeSocket | Promise<EdgeSocket>;
export type EdgeMp3Decode = (mp3: Uint8Array) => Promise<TtsResult>;

export interface EdgeTtsEngineOptions {
  /** Edge 音色 ShortName（如 zh-CN-XiaoxiaoNeural） */
  voice?: string;
  /** 默认语速（1.0 正常）；逐句 opts.speed 优先 */
  speed?: number;
  timeoutMs?: number;
  /** 测试注入 */
  socketFactory?: EdgeSocketFactory;
  /** 测试注入：一次性解码（给出后不再走增量解码） */
  decodeMp3?: EdgeMp3Decode;
  /** 测试注入：增量解码器工厂；默认 mpg123 增量解码 */
  createStreamDecoder?: () => Promise<EdgeStreamDecoder>;
}

/** 构造带鉴权参数的 Edge 朗读 WSS 地址 */
export function buildEdgeTtsUrl(): string {
  const params = new URLSearchParams({
    TrustedClientToken: EDGE_TRUSTED_CLIENT_TOKEN,
    'Sec-MS-GEC': generateEdgeSecMsGec(),
    'Sec-MS-GEC-Version': EDGE_SEC_MS_GEC_VERSION,
    ConnectionId: randomUUID().replace(/-/g, ''),
  });
  return `${WSS_ENDPOINT}?${params.toString()}`;
}

export async function createEdgeSocket(url: string): Promise<EdgeSocket> {
  // Next/tsup 可能把 ws 的可选原生加速依赖 bufferutil 解析为空模块，
  // 使长帧发送时报 “mask is not a function”；显式关闭该加速路径改用内置 JS mask。
  process.env.WS_NO_BUFFER_UTIL ??= '1';
  const { default: WebSocketImpl } = await import('ws');
  const socket = new WebSocketImpl(url, {
    headers: {
      Pragma: 'no-cache',
      'Cache-Control': 'no-cache',
      Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'Accept-Encoding': 'gzip, deflate, br, zstd',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
    },
  });
  return socket as unknown as EdgeSocket;
}
