/** 编排器工具循环测试夹具（批次 20 从 chat-orchestrator-tools.test.ts 外提，守 260 行预警） */
import type { OrchestratorEvent } from '../../../base/types';

export function toolCallSse(): string {
  const head = {
    choices: [
      {
        delta: {
          tool_calls: [
            { index: 0, id: 'call-1', type: 'function', function: { name: 'current_time', arguments: '' } },
          ],
        },
      },
    ],
  };
  const tail = {
    choices: [
      {
        delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] },
        finish_reason: 'tool_calls',
      },
    ],
  };
  return `data: ${JSON.stringify(head)}\n\ndata: ${JSON.stringify(tail)}\n\ndata: [DONE]\n\n`;
}

export function answerSse(text: string): string {
  const delta = { choices: [{ delta: { content: text } }] };
  const usage = {
    choices: [{ delta: {} }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
  };
  return `data: ${JSON.stringify(delta)}\n\ndata: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`;
}

/** 边解说边调工具：同一轮既有正文增量，又带一次工具调用 */
export function toolCallWithTextSse(text: string): string {
  const textDelta = { choices: [{ delta: { content: text } }] };
  const callHead = {
    choices: [
      {
        delta: {
          tool_calls: [
            { index: 0, id: 'call-1', type: 'function', function: { name: 'current_time', arguments: '' } },
          ],
        },
      },
    ],
  };
  const tail = {
    choices: [
      {
        delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] },
        finish_reason: 'tool_calls',
      },
    ],
  };
  return `data: ${JSON.stringify(textDelta)}\n\ndata: ${JSON.stringify(callHead)}\n\ndata: ${JSON.stringify(tail)}\n\ndata: [DONE]\n\n`;
}

export async function drain(generator: AsyncGenerator<OrchestratorEvent>) {
  const events: OrchestratorEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}
