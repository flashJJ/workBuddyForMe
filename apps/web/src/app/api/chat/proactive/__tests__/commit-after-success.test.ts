import { describe, expect, it, vi } from 'vitest';
import { commitAfterSuccess } from '../commit-after-success';

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

describe('v5.11 日期提醒产出后提交', () => {
  it('有非空 delta：原样透传并在流结束后提交', async () => {
    const commit = vi.fn();
    const events = [
      { event: 'meta', data: { messageId: 'x' } },
      { event: 'delta', data: { content: '今天是' } },
      { event: 'delta', data: { content: '一起看雪的日子。' } },
      { event: 'done', data: { content: '今天是一起看雪的日子。' } },
    ];
    const out = await collect(commitAfterSuccess(events, commit));
    expect(out).toEqual(events);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('空轮（只有 done 或空 delta）：不提交，额度留给下一次心跳', async () => {
    const commit = vi.fn();
    await collect(
      commitAfterSuccess(
        [
          { event: 'delta', data: { content: '   ' } },
          { event: 'done', data: { content: '' } },
        ],
        commit,
      ),
    );
    expect(commit).not.toHaveBeenCalled();
  });

  it('迭代中抛错（abort/上游失败）：不提交且错误透传', async () => {
    const commit = vi.fn();
    async function* failing() {
      yield { event: 'delta', data: { content: '开头' } };
      throw new Error('aborted');
    }
    await expect(collect(commitAfterSuccess(failing(), commit))).rejects.toThrow('aborted');
    expect(commit).not.toHaveBeenCalled();
  });
});
