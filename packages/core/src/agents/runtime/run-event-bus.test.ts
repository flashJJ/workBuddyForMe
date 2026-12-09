import { describe, expect, it } from 'vitest';
import { createRunEventBus, tapRunEvents } from './run-event-bus';

describe('v1.9 M2 RunEventBus 观察总线', () => {
  it('晚订阅者先收缓冲再收实时帧；close 后读完缓冲自然结束', async () => {
    const bus = createRunEventBus<string>();
    bus.publish('a');
    bus.publish('b');

    const sub = bus.subscribe();
    const late: string[] = [];
    const drain = (async () => {
      for (;;) {
        const r = await sub.next();
        if (r.done) break;
        late.push(r.value);
      }
    })();

    bus.publish('c');
    bus.close();
    await drain;
    expect(late).toEqual(['a', 'b', 'c']);
    expect(bus.size()).toBe(3);
  });

  it('等待中的订阅者被 publish 唤醒；多订阅者互不影响', async () => {
    const bus = createRunEventBus<number>();
    const s1 = bus.subscribe();
    const s2 = bus.subscribe();
    const p1 = s1.next();
    const p2 = s2.next();
    await Promise.resolve();
    bus.publish(42);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.value).toBe(42);
    expect(r2.value).toBe(42);
    bus.close();
  });

  it('订阅者提前 return 退订；新订阅者仍可从头读全量缓冲', async () => {
    const bus = createRunEventBus<string>();
    bus.publish('first');
    const gone = bus.subscribe();
    expect((await gone.next()).value).toBe('first');
    await gone.return!();
    bus.publish('second');

    const other = bus.subscribe();
    expect((await other.next()).value).toBe('first');
    expect((await other.next()).value).toBe('second');
    bus.close();
  });

  it('return() 唤醒挂起中的 next()（SSE 断连释放）', async () => {
    const bus = createRunEventBus<number>();
    const sub = bus.subscribe();
    const pending = sub.next();
    await Promise.resolve();

    const ret = await sub.return!();
    expect(ret.done).toBe(true);
    expect((await pending).done).toBe(true);

    // return 之后再 next 也直接结束，不会重新挂起
    expect((await sub.next()).done).toBe(true);
    bus.close();
  });

  it('有界缓冲裁剪后，新 live 订阅者与第二观察者仍能收到后续实时帧', async () => {
    const bus = createRunEventBus<number>({ maxBuffer: 3 });
    for (let i = 0; i < 5; i += 1) bus.publish(i);

    const late = bus.subscribeLive();
    const second = bus.subscribeLive();
    const lateNext = late.next();
    const secondNext = second.next();
    bus.publish(5);
    expect((await lateNext).value).toBe(5);
    expect((await secondNext).value).toBe(5);

    const replay = bus.subscribeFrom(1);
    expect((await replay.next()).value).toBe(3);
    expect((await replay.next()).value).toBe(4);
    expect((await replay.next()).value).toBe(5);
    await late.return!();
    await second.return!();
    await replay.return!();
    bus.close();
  });

  it('tapRunEvents：owner 消费帧被广播；终态关闭总线且返回值透传', async () => {
    async function* gen(): AsyncGenerator<string, number> {
      yield 'x';
      yield 'y';
      return 7;
    }
    const bus = createRunEventBus<string>();
    const sub = bus.subscribe();
    const seen: string[] = [];
    const drain = (async () => {
      for (;;) {
        const r = await sub.next();
        if (r.done) break;
        seen.push(r.value);
      }
    })();

    const owned = tapRunEvents(bus, gen());
    expect((await owned.next()).value).toBe('x');
    expect((await owned.next()).value).toBe('y');
    expect(await owned.next()).toEqual({ value: 7, done: true });
    await drain;
    expect(seen).toEqual(['x', 'y']);
  });
});
