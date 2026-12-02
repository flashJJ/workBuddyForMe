# 两个窗口，一个声音：桌面端语音出口仲裁

私聊窗做出来之后，问题立刻出现了：两个窗口都能发消息，也都能朗读。如果不管，会同时发生四件事：

1. 两边各自挂 SSE，各自请求 TTS，声音重叠；
2. 两边都往桌宠窗中继字幕，气泡来回抢；
3. 两边都想用麦克风，ASR 互相打断；
4. 关掉一个窗口，另一个窗口的播放队列可能悬空。

这不是「把音量调小」能解决的，需要一个明确的单点裁决：**同一时刻，只有一个窗口拥有语音出口**。

## 谁有资格出声

主进程维护一个最小的状态机：

```ts
class VoiceOutletBroker {
  private ownerId: VoiceWindowRole = 'main';
  private epoch = 0;

  claim(role) {
    const previous = this.ownerId;
    this.epoch += 1;
    this.ownerId = role;
    if (previous !== role) send(previous, { ownerId: role, epoch, state: 'revoked' });
    send(role, { ownerId: role, epoch, state: 'granted' });
    return { granted: true, ownerId: role, epoch };
  }

  release(role) {
    if (role !== this.ownerId) return;
    this.epoch += 1;
    this.ownerId = 'main';
    send(role, { ownerId: 'main', epoch, state: 'released' });
    send('main', { ownerId: 'main', epoch, state: 'granted' });
  }
}
```

规则只有几条：

- 默认 owner 是主窗；
- 任意窗口**显式发送消息或启动语音输入**时 claim，claim 总是授予——活跃操作优先；
- 旧 owner 收到 `revoked` 后取消播放、停止 ASR、释放麦克风，并丢弃后续音频帧；
- `release` 只有当前 owner 有效；窗口关闭/崩溃自动释放，owner 回落主窗；
- 每次 claim 递增 `epoch`，旧代际的迟到帧不许播放。

```mermaid
stateDiagram-v2
  [*] --> MainOwner
  MainOwner --> PetChatOwner: 私聊窗 claim
  PetChatOwner --> MainOwner: 主窗 claim
  PetChatOwner --> MainOwner: 私聊窗 release / 关闭
```

## 角色不能自报

渲染层可以发 `voice:claim`，但**不能声明自己是谁**。主进程拿 `event.sender` 和已注册的窗口实例比对，映射出 `main` 或 `pet-chat`；未注册窗口的 claim 直接拒绝。

这条约束很关键。否则任何一个页面都能把自己标成 owner，仲裁就失去意义。

## 渲染层只做两件事

`useVoiceOutlet(role)` 暴露 `isOwner`、`epoch`、`claim()`、`release()`。它做两件事：

1. 挂载时 `getState()` 对齐当前 owner，并订阅 `voice:owner`；
2. 发送前先 claim，claim 结果先写 ref 再 setState——保证同一轮请求带 `tts: true` 时，owner 判定已经生效。

非 owner 仍然接收文本、照常落库，只是丢弃带音频的帧。消息不能因为「静音」丢。

## 字幕归属

桌宠气泡也走同一条规则：只有 owner 的 `relayPerformance` 会被接受。两个窗口都开着时，非 owner 的表演回执不会写进桌宠窗，避免气泡闪烁。

关闭时主进程兜底：窗口销毁会触发 `release`，owner 回落主窗；如果私聊窗崩溃，也不会留下一个悬空的出口。

## 为什么不让两个都播

技术上可以混音，产品上是错的：

- 同一句话从两个窗口出来，会有几十毫秒的错位，听起来像回声；
- 两个窗口的播放队列独立，暂停、停止、barge-in 都要做跨窗协调；
- 麦克风是独占资源，两个 VAD 同时跑只会互相触发。

单点仲裁的代价是「切换时旧窗口要静音」，但这本来也是用户预期：谁在说话，谁出声。

## 这一版没做的

私聊窗的语音输入（ASR）仍是 P1：当前只有主窗启动免手提麦克风，私聊窗先保证文本 + TTS。等仲裁在真机上稳定，再把麦克风租约接进私聊窗。

窗口可以有两个，声音只能有一个。把这句话写成状态机，比在两边加 `if (isOwner)` 可靠得多。
