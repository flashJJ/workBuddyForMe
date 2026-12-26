import { chatRequestSchema } from '@wbfm/shared/schemas';
import type { TtsChunkSink, TtsSynthOptions } from '@wbfm/voice';
import { createRagRetriever } from '@wbfm/core/retrieval';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { sseResponse } from '@/lib/server/sse-stream';
import { getVoiceRuntime } from '@/lib/server/voice/voice-runtime-singleton';
import { withVoice } from '@/lib/server/voice/voice-chat-bridge';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(chatRequestSchema, await readJsonBody(request));
  // 在打开 SSE 前完成存在性校验，使 404/422 走统一 JSON 错误
  services.assistants.get(input.assistantId);
  // v7.40：仅新建会话时校验项目归属；已有会话忽略请求体 projectId
  if (!input.conversationId && input.projectId) services.projects.get(input.projectId);

  const retriever = createRagRetriever({ db: services.db, cipher: services.cipher });
  const events = services.orchestrator.streamChat({
    ...input,
    signal: request.signal,
    retrieve: retriever,
  });

  // v1.0：请求显式要求语音朗读时，旁路包装为「文本 + voice_audio」流。
  // 缺省（voice 缺省/tts=false）直接返回原事件流，行为与 v0.9 一致。
  if (input.voice?.tts) {
    const runtime = getVoiceRuntime();
    const avatarModelId = input.voice.avatarModelId;
    const explicitSid = input.voice.speakerId;
    return sseResponse(
      withVoice(events, {
        // v7.13：未显式带 sid 时按 avatarModelId（缺省当前角色）的角色卡/预设解析声线
        tts: {
          synthesize: (text: string, opts?: TtsSynthOptions) =>
            runtime.synthesize(
              text,
              opts?.speakerId ?? explicitSid,
              opts?.speed,
              avatarModelId,
            ),
          synthesizeStream: (
            text: string,
            opts: TtsSynthOptions | undefined,
            sink: TtsChunkSink,
          ) => runtime.synthesizeStream(
            text,
            explicitSid !== undefined ? { ...opts, speakerId: explicitSid } : opts,
            sink,
            avatarModelId,
          ),
        },
        signal: request.signal,
      }),
    );
  }

  return sseResponse(events);
});
