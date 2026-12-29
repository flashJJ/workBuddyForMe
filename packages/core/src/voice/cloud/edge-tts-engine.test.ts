import { describe, expect, it, vi } from 'vitest';
import {
  EdgeTtsEngine,
  type EdgeSocket,
  type EdgeSocketFactory,
} from './edge-tts-engine';
import type { EdgeStreamDecoder } from './edge-tts-decode';

type Listener = (...args: never[]) => void;

class FakeSocket {
  readonly sent: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Listener[]>();

  on(event: string, listener: Listener): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      (listener as (...values: unknown[]) => void)(...args);
    }
  }
}

function audioFrame(payload: Buffer): Buffer {
  const header = Buffer.from('X-RequestId:test\r\nPath:audio\r\n\r\n', 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(header.length);
  return Buffer.concat([length, header, payload]);
}

function textFrame(path: string): Buffer {
  return Buffer.from(`X-RequestId:test\r\nPath:${path}\r\n\r\n{}`, 'utf8');
}

function makeEngine(
  run: (socket: FakeSocket) => void,
  options: {
    decode?: () => Promise<{ samples: Float32Array; sampleRate: number }>;
    streamDecoder?: () => {
      decode: (mp3: Uint8Array) => { samples: Float32Array; sampleRate: number };
      free: () => void;
    };
  } = {},
) {
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  const factory: EdgeSocketFactory = (url) => {
    const socket = new FakeSocket();
    sockets.push(socket);
    urls.push(url);
    setTimeout(() => {
      socket.emit('open');
      run(socket);
    }, 0);
    return socket as unknown as EdgeSocket;
  };
  const engine = new EdgeTtsEngine({
    voice: 'zh-CN-XiaoxiaoNeural',
    timeoutMs: 2000,
    socketFactory: factory,
    ...(options.streamDecoder
      ? {}
      : {
          decodeMp3:
            options.decode ??
            (async () => ({ samples: new Float32Array([0.5, -0.5]), sampleRate: 24_000 })),
        }),
    ...(options.streamDecoder ? { createStreamDecoder: async () => options.streamDecoder!() } : {}),
  });
  return { engine, sockets, urls };
}

/** 把每个字节当作 0.1 的样本，便于验证分片边界 */
function byteStreamDecoder(onFree?: () => void) {
  return {
    decode: (mp3: Uint8Array) => ({
      samples: Float32Array.from(Array.from(mp3, (byte) => byte / 10)),
      sampleRate: 24_000,
    }),
    free: () => onFree?.(),
  };
}

describe('EdgeTtsEngine（微软在线朗读）', () => {
  it('按协议发送 config/SSML，解码音频分片并关闭连接', async () => {
    const { engine, sockets, urls } = makeEngine((socket) => {
      socket.emit('message', audioFrame(Buffer.from([1, 2, 3])), true);
      socket.emit('message', audioFrame(Buffer.from([4, 5])), true);
      socket.emit('message', textFrame('turn.end'), false);
    });

    const result = await engine.synthesize('你好');

    expect(Array.from(result.samples)).toEqual([0.5, -0.5]);
    expect(result.sampleRate).toBe(24_000);
    expect(sockets[0]!.sent[0]).toContain('Path:speech.config');
    expect(sockets[0]!.sent[0]).toContain('audio-24khz-48kbitrate-mono-mp3');
    expect(sockets[0]!.sent[1]).toContain('Path:ssml');
    expect(sockets[0]!.sent[1]).toContain("name='zh-CN-XiaoxiaoNeural'");
    expect(sockets[0]!.sent[1]).toContain('你好');
    expect(sockets[0]!.closed).toBe(true);
    expect(urls[0]).toContain('Sec-MS-GEC=');
    expect(urls[0]).toContain('Sec-MS-GEC-Version=2-');
  });

  it('语速映射为 SSML rate 百分比并转义文本', async () => {
    const { engine, sockets } = makeEngine((socket) => {
      socket.emit('message', audioFrame(Buffer.from([1])), true);
      socket.emit('message', textFrame('turn.end'), false);
    });

    await engine.synthesize('a < b & c', { speed: 1.5 });

    const ssml = sockets[0]!.sent[1]!;
    expect(ssml).toContain("rate='+50%'");
    expect(ssml).toContain('a &lt; b &amp; c');
  });

  it('连接在 turn.end 前中断时报错', async () => {
    const { engine } = makeEngine((socket) => {
      socket.emit('close', 1006, Buffer.alloc(0));
    });
    await expect(engine.synthesize('你好')).rejects.toThrow(/连接中断/);
  });

  it('未返回音频时报错', async () => {
    const { engine } = makeEngine((socket) => {
      socket.emit('message', textFrame('turn.end'), false);
    });
    await expect(engine.synthesize('你好')).rejects.toThrow(/未返回音频/);
  });

  it('B-165：空音频故障输出诊断 trace（长度/哈希/分片统计，不落原文）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const noAudio = makeEngine((socket) => {
        socket.emit('message', textFrame('turn.end'), false);
      });
      await expect(noAudio.engine.synthesize('你好')).rejects.toThrow(/未返回音频/);
      const noAudioTrace = String(warn.mock.calls.at(-1)?.[0] ?? '');
      expect(noAudioTrace).toContain('[voice:tts:trace] edge 空音频(no-audio)');
      expect(noAudioTrace).toContain('textLen=2');
      expect(noAudioTrace).toContain('audioChunks=0');
      expect(noAudioTrace).toContain('mp3Bytes=0');
      expect(noAudioTrace).not.toContain('你好');

      const decodeEmpty = makeEngine(
        (socket) => {
          socket.emit('message', audioFrame(Buffer.from([1, 2, 3])), true);
          socket.emit('message', textFrame('turn.end'), false);
        },
        {
          streamDecoder: () => ({
            decode: () => ({ samples: new Float32Array(0), sampleRate: 24_000 }),
            free: () => undefined,
          }),
        },
      );
      await expect(decodeEmpty.engine.synthesize('你好')).rejects.toThrow(/未返回音频/);
      const decodeTrace = String(warn.mock.calls.at(-1)?.[0] ?? '');
      expect(decodeTrace).toContain('空音频(decode-empty)');
      expect(decodeTrace).toContain('audioChunks=1');
      expect(decodeTrace).toContain('mp3Bytes=3');
    } finally {
      warn.mockRestore();
    }
  });

  it('abort 取消进行中的合成', async () => {
    const controller = new AbortController();
    const { engine } = makeEngine(() => undefined);
    const pending = engine.synthesize('你好', { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toThrow(/合成已取消/);
  });

  it('v4.20 增量解码：音频分片边收边经 sink 下发并释放解码器', async () => {
    let freed = 0;
    const received: number[][] = [];
    const { engine } = makeEngine(
      (socket) => {
        socket.emit('message', audioFrame(Buffer.from([1, 2, 3])), true);
        socket.emit('message', audioFrame(Buffer.from([4, 5])), true);
        socket.emit('message', textFrame('turn.end'), false);
      },
      { streamDecoder: () => byteStreamDecoder(() => freed++) },
    );

    const result = await engine.synthesizeStream('你好', undefined, (chunk) => {
      received.push(Array.from(chunk.samples));
    });

    // Float32 精度：按 5 位小数比较
    const rounded = (values: number[]) => values.map((value) => Number(value.toFixed(5)));
    expect(received.map(rounded)).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5],
    ]);
    expect(rounded(Array.from(result.samples))).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
    expect(result.sampleRate).toBe(24_000);
    expect(freed).toBe(1);
  });

  it('v4.20 增量解码失败时抛解码错误', async () => {
    const { engine } = makeEngine(
      (socket) => {
        socket.emit('message', audioFrame(Buffer.from([1])), true);
        socket.emit('message', textFrame('turn.end'), false);
      },
      {
        streamDecoder: () => ({
          decode: () => {
            throw new Error('bad frame');
          },
          free: () => undefined,
        }),
      },
    );

    await expect(engine.synthesizeStream('你好', undefined, () => undefined)).rejects.toThrow(
      /解码失败：bad frame/,
    );
  });

  it('turn.end 先于异步解码器就绪时，等待解码完成再收尾', async () => {
    let resolveReady!: (decoder: EdgeStreamDecoder) => void;
    const ready = new Promise<EdgeStreamDecoder>((resolve) => { resolveReady = resolve; });
    let freed = 0;
    const engine = new EdgeTtsEngine({
      voice: 'zh-CN-XiaoxiaoNeural', timeoutMs: 2000,
      socketFactory: () => {
        const socket = new FakeSocket();
        setTimeout(() => {
          socket.emit('open');
          socket.emit('message', audioFrame(Buffer.from([1])), true);
          socket.emit('message', textFrame('turn.end'), false);
          setTimeout(() => resolveReady({ decode: () => ({ samples: new Float32Array([0.25]), sampleRate: 24000 }), free: () => { freed++; } }), 10);
        }, 0);
        return socket as unknown as EdgeSocket;
      },
      createStreamDecoder: () => ready,
    });
    const result = await engine.synthesizeStream('你好', undefined, () => undefined);
    expect(Array.from(result.samples)).toEqual([0.25]);
    expect(freed).toBe(1);
  });
});
