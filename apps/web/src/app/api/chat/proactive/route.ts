import { claimSelfInitiative } from '@wbfm/core';
import { proactiveRequestSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { sseResponse } from '@/lib/server/sse-stream';
import { getVoiceRuntime } from '@/lib/server/voice/voice-runtime-singleton';
import { withVoice } from '@/lib/server/voice/voice-chat-bridge';

export const dynamic = 'force-dynamic';

/** v5.8：主动发起被配额/静默/冷却挡住时返回空轮，前端不会产生气泡 */
async function* silentProactiveStream() {
  yield { event: 'done' as const, data: { content: '', usage: null } };
}

/**
 * F8 主动说话：空闲触发的 skip-history 轻量轮。
 * v5.8：selfInitiativeEnabled 开启时改用心愿驱动；被挡住则返回空轮（不退回通用问候）。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(proactiveRequestSchema, await readJsonBody(request));
  // 助手存在性校验，使 404 走统一 JSON 错误
  services.assistants.get(input.assistantId);

  let initiativePrompt: string | undefined;
  if (services.settings.get().selfInitiativeEnabled === true) {
    const claim = claimSelfInitiative(
      { db: services.db, cipher: services.cipher },
      {
        quiet: input.selfContext?.quiet,
        focus: input.selfContext?.focus,
        sleeping: input.selfContext?.sleeping,
        channel: input.selfContext?.channel,
      },
    );
    if (!claim.ok) return sseResponse(silentProactiveStream());
    initiativePrompt = claim.prompt;
  }

  const events = services.orchestrator.streamProactive({
    assistantId: input.assistantId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(initiativePrompt ? { initiativePrompt } : {}),
    signal: request.signal,
  });

  if (input.voice?.tts) {
    const runtime = getVoiceRuntime();
    return sseResponse(
      withVoice(events, {
        tts: {
          synthesize: (text: string) => runtime.synthesize(text, input.voice?.speakerId),
        },
        signal: request.signal,
      }),
    );
  }

  return sseResponse(events);
});
