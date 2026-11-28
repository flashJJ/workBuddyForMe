/**
 * v5.11：日期提醒「产出后提交」。
 *
 * 流式轮真正说出口（有非空 delta）才提交标记与审计；空轮、abort、上游错误
 * 都不提交，额度留给下一次心跳补发。generator 被提前取消时不会执行 commit。
 */

interface StreamEvent {
  event: string;
  data: unknown;
}

export async function* commitAfterSuccess<T extends StreamEvent>(
  events: AsyncIterable<T> | Iterable<T>,
  commit: () => void,
): AsyncGenerator<T> {
  let produced = '';
  for await (const item of events) {
    if (item.event === 'delta') {
      const content = (item.data as { content?: unknown }).content;
      if (typeof content === 'string') produced += content;
    }
    yield item;
  }
  if (produced.trim()) commit();
}
