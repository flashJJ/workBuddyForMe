# 跨窗同步：只广播「哪条会话变了」

两个窗口共用同一条私聊会话。主窗发了一句，私聊窗应该看到；私聊窗停止生成，主窗的状态也不该落后。但两个窗口各有自己的 React Query 缓存，谁都不知道对方刚刚写了什么。

最常见的选择是让一个窗口做「状态源」，另一个订阅镜像。我们没这么做，因为镜像的状态一多，迟早会漏字段。

这一版只广播一件事：**哪条会话变了**。

## 一条极小的消息

```ts
interface ChatBroadcastMessage {
  type: 'conversation-updated';
  conversationId: string;
  kind: 'work' | 'pet';
  reason: 'message' | 'title' | 'deleted' | 'stopped';
  at: number;
}
```

通过 `BroadcastChannel('wbfm-chat')` 发出。发送时机只有四个：消息完成、标题变更、会话删除、停止生成。

接收方不解包消息体，也不做乐观更新，只做两件小事：

```ts
channel.onmessage = (event) => {
  const message = parseChatBroadcast(event.data);
  if (!message) return;
  if (message.conversationId === currentConversationId) {
    qc.invalidateQueries({ queryKey: QUERY_KEYS.messages(message.conversationId) });
  }
  qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations });
};
```

- 同会话：失效消息查询，重取一遍；
- 所有窗口：失效会话列表，标题和最后消息时间可能变了；
- 不自动切换会话，不自动发送消息，不重复发起请求。

消息体仍然只有服务端一个真源。广播只是「缓存过期通知」，不是数据通道。

## 为什么不用 WebSocket

这是本地单机应用，两个窗口在同一个进程组里。BroadcastChannel 是浏览器原生能力，零依赖、零端口、零重连逻辑。为两个窗口引入一条 WebSocket，是在给自己制造运维面。

## 广播会丢，所以还有兜底

BroadcastChannel 不是可靠传输：窗口刚加载、页面正在刷新、消息在事件循环里被丢弃，都可能发生。兜底是窗口聚焦：

```ts
window.addEventListener('focus', () => {
  if (currentConversationId) {
    qc.invalidateQueries({ queryKey: QUERY_KEYS.messages(currentConversationId) });
  }
});
```

用户切回窗口时再取一次。广播是实时性优化，聚焦刷新是正确性底线。

## 布局分叉，链路不分叉

私聊窗隐藏了工作台专属控件：会话侧栏、助手切换、分享、搜索、任务模式、阶段条、召回条都不渲染；保留消息、输入、语音、停止与重试。顶栏「回到工作台」只聚焦主窗，不关闭私聊窗。

但消息查询、发送、SSE、重试、TTS 全部共用同一套实现。布局可以分叉，链路不能。

## 结果

- 私聊窗发送后，另一个窗口在 10 秒内看到同一条消息（或聚焦即刷新）；
- 窗口关闭、刷新、广播丢失，都不会导致消息停留在旧状态；
- 没有新增数据库表、没有新增备份字段、没有新增服务。

跨窗同步最容易过度设计。把「状态镜像」换成「缓存失效」，代码量和出错面都小了一个数量级。
