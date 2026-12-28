import { describe, expect, it, vi } from 'vitest';
import type { OrchestratorEvent } from '@wbfm/core/chat';
import { withVoice, type VoiceBridgeEvent } from './voice-chat-bridge';

type Synth = (text: string) => Promise<{ samples: Float32Array; sampleRate: number }>;

async function collect(events: OrchestratorEvent[], synth?: Synth) {
  async function* source(): AsyncGenerator<OrchestratorEvent> {
    for (const e of events) yield e;
  }
  const tts = {
    synthesize:
      synth ??
      (async () => ({ samples: new Float32Array([0.1]), sampleRate: 16000 })),
  };
  const out: VoiceBridgeEvent[] = [];
  for await (const e of withVoice(source(), { tts })) out.push(e);
  return out;
}

describe('withVoice 语音桥', () => {
  it('增量 delta：首逗号快出，事件夹在文本流之间且收尾有终态帧', async () => {
    const events = await collect([
      { event: 'meta', data: { messageId: 'm1', conversationId: 'c1' } },
      { event: 'delta', data: { content: '你好呀，' } },
      { event: 'delta', data: { content: '今天天气不错。' } },
      { event: 'done', data: { content: '你好呀，今天天气不错。', usage: null } },
    ]);

    const kinds = events.map((e) => e.event);
    // 第一段语音帧出现在第一个 delta 之后、done 之前
    const firstAudio = kinds.indexOf('voice_audio');
    expect(firstAudio).toBeGreaterThan(kinds.indexOf('delta'));
    expect(kinds.indexOf('done')).toBeGreaterThan(firstAudio);

    // 两段真实音频 + 一个终态空帧
    const audioEvents = events.filter((e) => e.event === 'voice_audio');
    expect(audioEvents.length).toBe(3);
    expect(audioEvents[0]?.event).toBe('voice_audio');
    expect((audioEvents[2]?.data as { final: boolean }).final).toBe(true);

    // 首个片段有 base64 音频
    const first = audioEvents[0]!.data as { spoken: string; audio: string | null };
    expect(first.spoken).toBe('你好呀，');
    expect(first.audio).toBeTruthy();

    // 状态 speaking→idle
    expect(kinds).toContain('voice_state');
    const states = events.filter((e) => e.event === 'voice_state').map((e) => (e.data as { state: string }).state);
    expect(states[0]).toBe('speaking');
    expect(states.at(-1)).toBe('idle');

    // 原始事件全部保留
    expect(kinds).toContain('meta');
    expect(kinds.filter((k) => k === 'done')).toHaveLength(1);
  });

  it('全文式 delta（非流式 fallback）也能正确差分，不重复朗读', async () => {
    const synth = vi.fn(async () => ({ samples: new Float32Array([0.1]), sampleRate: 16000 }));
    const events = await collect(
      [
        { event: 'delta', data: { content: '好的。' } },
        { event: 'done', data: { content: '好的。', usage: null } },
      ],
      synth,
    );
    const spoken = events
      .filter((e) => e.event === 'voice_audio')
      .map((e) => (e.data as { spoken: string }).spoken)
      .filter(Boolean);
    expect(spoken).toEqual(['好的。']);
  });

  it('纯表情标签片段：audio=null 仅驱动字幕', async () => {
    const events = await collect([
      { event: 'delta', data: { content: '[joy]' } },
      { event: 'done', data: { content: '[joy]', usage: null } },
    ]);
    const audio = events.filter((e) => e.event === 'voice_audio').map((e) => e.data as {
      spoken: string;
      audio: string | null;
    });
    expect(audio[0]).toMatchObject({ spoken: '', audio: null });
  });

  it('TTS 单句抛错：降级为字幕帧且不影响后续文本事件', async () => {
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      yield { event: 'delta', data: { content: '你好。' } };
      yield { event: 'done', data: { content: '你好。', usage: null } };
    }
    const out: VoiceBridgeEvent[] = [];
    const tts = {
      synthesize: async () => {
        throw new Error('engine down');
      },
    };
    for await (const e of withVoice(source(), { tts })) out.push(e);
    const firstAudio = out.find((e) => e.event === 'voice_audio');
    expect(firstAudio?.data).toMatchObject({ audio: null, spoken: '你好。' });
    expect(out.map((e) => e.event)).toContain('done');
  });

  it('慢合成不阻塞文本：done 文本帧先于合成完成下发（零背压）', async () => {
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      yield { event: 'delta', data: { content: '第一句。' } };
      yield { event: 'delta', data: { content: '第二句。' } };
      yield { event: 'done', data: { content: '第一句。第二句。', usage: null } };
    }
    // 每句合成 50ms；旧串行实现下 done 至少要等 100ms
    const synth = vi.fn(
      async () =>
        new Promise<{ samples: Float32Array; sampleRate: number }>((resolve) =>
          setTimeout(() => resolve({ samples: new Float32Array([0.1]), sampleRate: 16000 }), 50),
        ),
    );

    const timed: Array<{ event: string; t: number }> = [];
    const t0 = Date.now();
    for await (const e of withVoice(source(), { tts: { synthesize: synth } })) {
      timed.push({ event: e.event, t: Date.now() - t0 });
    }

    const doneAt = timed.find((x) => x.event === 'done')!.t;
    expect(doneAt).toBeLessThan(40);
    // 连接为尾部音频保活：两帧音频在 done 之后仍按序到达，再 final 收尾
    const audioFrames = timed.filter((x) => x.event === 'voice_audio');
    expect(audioFrames).toHaveLength(3);
    expect((audioFrames[2] as unknown as { event: string }).event).toBe('voice_audio');
    expect(synth).toHaveBeenCalledTimes(2);
  });

  it('流式合成 + 上游停顿：音频帧不等下一个文本事件，wake 即时下发', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      yield { event: 'delta', data: { content: '你好呀，' } };
      // 模拟模型/工具停顿：上游 next() 长时间不返回
      await gate;
      yield { event: 'done', data: { content: '你好呀，', usage: null } };
    }
    const tts = {
      synthesize: async () => ({ samples: new Float32Array([0.1]), sampleRate: 16000 }),
      synthesizeStream: async (
        _text: string,
        _opts: unknown,
        sink: (chunk: { samples: Float32Array; sampleRate: number }) => void,
      ) => {
        sink({ samples: new Float32Array([0.2]), sampleRate: 16000 });
        return { samples: new Float32Array([0.2]), sampleRate: 16000 };
      },
    };
    const iterator = withVoice(source(), { tts })[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value?.event).toBe('delta');

    const winner = await Promise.race([
      iterator.next().then((step) => ({ kind: 'next' as const, step })),
      new Promise<{ kind: 'timeout' }>((resolve) =>
        setTimeout(() => resolve({ kind: 'timeout' }), 200),
      ),
    ]);
    expect(winner.kind).toBe('next');
    if (winner.kind === 'next') {
      // 先 speaking 再音频，且两帧都在上游 gate 未放行时到达
      if (winner.step.value?.event === 'voice_state') {
        const audio = await iterator.next();
        expect(audio.value?.event).toBe('voice_audio');
      } else {
        expect(winner.step.value?.event).toBe('voice_audio');
      }
    }

    release();
    for (;;) {
      const step = await iterator.next();
      if (step.done) break;
    }
  });

  it('尾部合成期间按帧就绪即时下发，不整段压到合成链结束', async () => {
    const long = '甲'.repeat(45); // 无标点：done 时 flush，被切成 40 + 5 两块
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      yield { event: 'delta', data: { content: long } };
      yield { event: 'done', data: { content: long, usage: null } };
    }
    const frames: Array<{ t: number; spoken: string }> = [];
    const t0 = Date.now();
    const tts = {
      // 第一块 30ms、第二块 200ms：旧实现要等第二块合成完才把两帧一起吐出
      synthesize: (text: string) =>
        new Promise<{ samples: Float32Array; sampleRate: number }>((resolve) =>
          setTimeout(
            () => resolve({ samples: new Float32Array([0.1]), sampleRate: 16000 }),
            text.length > 10 ? 30 : 200,
          ),
        ),
    };
    for await (const e of withVoice(source(), { tts })) {
      if (e.event !== 'voice_audio') continue;
      const data = e.data as { spoken: string; audio: string | null };
      if (data.audio) frames.push({ t: Date.now() - t0, spoken: data.spoken });
    }

    expect(frames).toHaveLength(2);
    expect(frames[0]!.spoken).toBe('甲'.repeat(40));
    expect(frames[0]!.t).toBeLessThan(150);
    expect(frames[1]!.t - frames[0]!.t).toBeGreaterThan(100);
  });

  it('v7.70：消费者中途退出时关闭上游生成器，触发 orchestrator 清理', async () => {
    let cleaned = false;
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      try {
        yield { event: 'delta', data: { content: '你好。' } };
        yield { event: 'delta', data: { content: '世界。' } };
      } finally {
        cleaned = true;
      }
    }
    const stream = withVoice(source(), {
      tts: { synthesize: async () => ({ samples: new Float32Array([0.1]), sampleRate: 16000 }) },
    });
    for await (const _event of stream) break;
    expect(cleaned).toBe(true);
  });

  it('超长无标点片段按块合成：多帧音频保序，仅首块携带原字幕片段', async () => {
    const long = `${'甲'.repeat(45)}。`;
    async function* source(): AsyncGenerator<OrchestratorEvent> {
      yield { event: 'delta', data: { content: long } };
      yield { event: 'done', data: { content: long, usage: null } };
    }
    const spokenTexts: string[] = [];
    const synth = vi.fn(async (text: string) => {
      spokenTexts.push(text);
      return { samples: new Float32Array([0.1]), sampleRate: 16000 };
    });
    const out: VoiceBridgeEvent[] = [];
    for await (const e of withVoice(source(), { tts: { synthesize: synth } })) out.push(e);

    expect(synth).toHaveBeenCalledTimes(2);
    expect(spokenTexts.join('')).toBe(long);

    const audio = out.filter((e) => e.event === 'voice_audio') as Array<{
      data: { fragment: string; spoken: string; audio: string | null; final: boolean };
    }>;
    expect(audio).toHaveLength(3); // 两块音频 + final
    expect(audio[0]!.data.fragment).toBe(long);
    expect(audio[1]!.data.fragment).toBe('');
    expect(audio[0]!.data.audio).toBeTruthy();
    expect(audio[1]!.data.audio).toBeTruthy();
    expect(audio[2]!.data.final).toBe(true);
  });
});
