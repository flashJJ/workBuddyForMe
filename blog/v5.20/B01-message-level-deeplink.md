# 从会话跳到消息：深链粒度要和数据粒度对齐

能从预览卡片跳回原会话，已经解决了大半问题。但在一个几百条消息的长会话里，「跳到会话」和「找到那句话」之间还隔着一段手动滚动——而那恰恰是最烦的一段。

把跳转从会话细化到消息，工程量小得意外：聊天页本来就支持按消息 id 定位，缺的只是检索结果没有带上这个 id。

## 聊天页早就能定位消息

`/chat?conversation=<id>&message=<id>` 一直在被使用，只是之前服务于另一条链路。整条路径是现成的：

```ts
// 服务端读取查询参数
<ChatPage deepLinkConversationId={params.conversation} deepLinkMessageId={params.message} />

// 消息列表按 id 找到节点并滚动居中
containerRef.current?.querySelector(`[data-message-id="${highlightMessageId}"]`)
  ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
```

虚拟列表这里还有一个必须处理的细节：一旦命中某条消息，就强制渲染全量行。否则目标节点可能根本还没挂载，`querySelector` 什么也找不到，跳转就静默失败。

所以缺的不是能力，是数据。检索结果原先精确到会话，前端只能跳到顶部。

## 给检索结果补一个 id

召回有两条路径，两条都要改：

| 路径 | 改动 |
|---|---|
| FTS 召回 | `SELECT` 增加 `m.id` |
| 2-gram 回退扫描 | `SELECT` 增加 `m.id` |

只改一条，就会出现「FTS 有命中时能定位、走回退时只能跳到会话」的分裂行为。这种时好时坏的问题最难排查，因为正常情况下永远看不到它。

打分阶段把行 id 写进结果：

```ts
scored.push({
  assistantName: assistantNames.get(row.assistant_id) ?? '助手',
  conversationId: row.conversation_id,
  messageId: row.id,
  title: clip(row.title || '未命名会话', 18),
  at: row.created_at,
  content: excerptOf(row.content, queryGrams),
  score: overlap,
});
```

关键在这一行：`row` 同时也是生成 `content` 摘录的那一行。摘录来源和跳转目标必须是同一条消息，否则会出现「卡片上写着这句，跳过去高亮的是另一句」——比不定位更糟。

## 每会话一条，id 自然就是展示那条

检索本身已经做了会话去重：按得分排序后，每个会话只保留第一条。所以 `messageId` 不需要额外查询、不需要二次匹配，它就是被展示的那条消息。

提示词注入块不受影响：它只拼接助手名、标题、相对时间和摘录，从不输出 id。id 是给前端导航用的，进上下文既无意义，也白占预算。

## 前端两段都要编码

```ts
const conversation = encodeURIComponent(snippet.conversationId);
const message = encodeURIComponent(snippet.messageId);
router.push(`/chat?conversation=${conversation}&message=${message}`);
```

id 目前是安全字符集，依然要编码。拼接 URL 时的编码不是「现在需不需要」，而是「换 id 规则那天不要出事」。

## 列表 key 绑定到消息 id

key 从「会话加时间」这类派生组合改成 `messageId`。

理由不是现在的数据会撞——每会话只留一条，拼出来的 key 也唯一。但 key 应该绑定实体的身份，而不是绑定「当前去重策略恰好让它唯一」这个推论。哪天放开每会话多条，或者时间精度不够导致同一分钟内出现两条，派生 key 立刻重复，React 会警告并复用错误的节点，而错位只发生在列表局部，很难看出来。

## 文案的粒度跟着改

动作从「回到这段对话」变成「回到这段话」。文案必须和跳转粒度一致：跳转已经精确到消息，文案还说「对话」，用户会以为只是打开会话，不会预期页面自动滚到某一句。

## 定位失败怎么办

消息被删、会话被清空时，聊天页已有的处理是：列表里找不到这个 id，就提示一次、不反复刷屏，也不阻断正常浏览。

这一版没有额外加「定位失败」的兜底 UI。复用既有链路的收益之一，就是兜底也是现成的——多写一套反而会和原逻辑不一致，比如一边 toast 一边又跳回顶部。

## 为什么不在前端反查消息

另一种做法是跳过去之后，在聊天页里用摘录文本去匹配消息。看着不用改后端，实际更脆：

- 要对会话消息再做一次全量扫描，且要处理虚拟列表还没加载完的时间窗；
- 摘录被截断、加了省略号，原文匹配必然失败；
- 同一条消息里重复出现同一句话时，匹配到哪一条是随机的。

消息 id 是唯一且稳定的，让它在检索时就跟着返回，比事后猜要便宜得多。

## 类型要跟着一起补

前端的片段类型补上 `messageId`：

```ts
export interface SelfOperatorSnippet {
  assistantName: string;
  conversationId: string;
  /** 命中消息 id，用于精确跳转 */
  messageId: string;
  title: string;
  at: string;
  content: string;
}
```

两端字段同名同构，漏改一处会在类型检查里直接报错，不会留到运行时才变成 `message=undefined`。这类「结构对齐」的成本几乎为零，收益是把一次可能的线上问题挡在类型层面。

## 一条经验

深链的参数不是越多越好，而是「深度刚好等于用户想指的东西」。会话级能覆盖大多数场景，剩下的全部集中在长会话里；而长会话恰恰是最需要指路的地方。既然如此，就不该在数据层留一个「只知道会话」的截断——把 id 一路带到底，前端才有得选。
