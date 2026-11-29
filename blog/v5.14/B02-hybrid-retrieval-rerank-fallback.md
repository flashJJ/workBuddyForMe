# FTS 召回加 2-gram 重排：混合检索里的分工

给消息建好 3-gram 全文索引之后，第一个念头是「直接按 bm25 排序输出就完事了」。试了一下不行：bm25 奖励的是「命中的不同 3-gram 多」，一段啰嗦的长消息只要反复出现主题词，很容易压过一句真正说到点上的短话。中文尤其明显，「这个方案我们需要再看一下预算的部分」和「预算砍一半」在 bm25 眼里前者更相关。

另一个约束来自展示端：摘录怎么截、同一会话只取一条、最多三条、总字数不超预算，这套契约上一版就定好了，不想因为换了召回方式就重写。

于是分成两段：**索引负责把候选从几万条缩到几十条，2-gram 负责把这几十条排出人觉得对的顺序。**

## 查询先变成一组 3-gram

```ts
export function buildTrigramQuery(query: string, maxTerms = 24): string | null {
  const cleaned = query.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  if (cleaned.length < 3) return null;
  const terms = new Set<string>();
  for (let i = 0; i + 3 <= cleaned.length && terms.size < maxTerms; i += 1) {
    terms.add(cleaned.slice(i, i + 3));
  }
  return [...terms].map(quoteTerm).join(' OR ');
}
```

四个决定：

- **先去标点再切。** 用户打的是「预算……到底怎么算？」。标点如果留在里面，会切出「算？」这种永远不可能命中的 gram，白占名额。
- **滑动切、去重、封顶 24 个。** 一句 200 字的需求会切出近 200 个 3-gram，全丢给 MATCH 表达式既慢又没意义。截断到 24 个，实际覆盖的是句首那一大段——查询句的重点通常在前面。
- **用 OR 而不是 AND。** AND 要求每个 3-gram 都出现，长查询几乎必然零结果。召回阶段从宽，精确性交给重排。
- **每个 term 加双引号，内部双引号转义成两个。** FTS5 的 `MATCH` 表达式是一门小语法，用户输入里出现引号、`*`、`-` 这类字符时，不加引号会被当成运算符，直接抛语法错误。

`length < 3` 返回 `null`，调用方据此跳过整条 FTS 路径——注意是「返回 null」而不是「返回空字符串」，空字符串交给 MATCH 同样会报错。

## 第一路：bm25 取前 80 条

```sql
 SELECT m.id, m.conversation_id, c.assistant_id, c.title, m.content, m.created_at
   FROM messages_fts
   JOIN messages m ON m.rowid = messages_fts.rowid
   JOIN conversations c ON c.id = m.conversation_id
 WHERE messages_fts MATCH @match
   AND m.role IN ('user', 'assistant')
   AND m.created_at >= @since
   AND m.conversation_id <> @exclude
   AND length(m.content) BETWEEN 4 AND 2000
 ORDER BY bm25(messages_fts)
 LIMIT 80
```

后来索引改成 external content，关联键从 `message_id` 换成 `m.rowid = messages_fts.rowid`，召回逻辑不变。

几个过滤条件都不是随手加的：

- `created_at >= @since` 把窗口限定在最近 90 天，和旧的扫描口径保持一致，不让「翻旧账」变成「翻考古」；
- `conversation_id <> @exclude` 排除当前会话——那些话就在上下文里，再翻出来纯属浪费预算；
- `length BETWEEN 4 AND 2000` 挡掉「好」「嗯」和超长粘贴。太短没信息量，太长会把整块预算吃掉。

`LIMIT 80` 是个折中：够重排挑出三条，又不会让下一步的 2-gram 计算把首字延迟拖垮。

## 第二路：仍然是 2-gram 重排

候选进来之后，走的是和旧实现完全相同的打分函数：

```ts
const contentGrams = bigramsOf(row.content, true);
let overlap = 0;
for (const gram of queryGrams) {
  if (contentGrams.has(gram)) overlap += 1;
}
if (overlap < 2) continue;
```

`bigramsOf(..., true)` 的第二个参数会跳过一张噪声词表（「什么」「怎么」「可以」「我们」这类高频双字组合）。不跳过的话，几乎每条消息都能和查询共享两三个无意义 gram，排序直接失效。

`overlap < 2` 是命中门槛：只重合一个双字词不算相关。这条门槛在 FTS 之后依然保留，是因为 FTS 允许多个 3-gram 只命中一个——而一个 3-gram 里可能两个双字组合都是噪声。

摘录也在这一步生成：找到第一个命中的双字位置，向前 20 字、向后 40 字截一段，两端补省略号，最后夹到 60 字。找不到命中位置（比如命中来自英文词，而正文那处是大写，逐字比较没对上）就退回第一句话。

## 每会话最多一条

排序完成后按「分数降序、时间降序」扫一遍，用 `Set` 记录已出现的会话 id：

```ts
for (const item of scored) {
  if (seen.has(item.conversationId)) continue;
  seen.add(item.conversationId);
  result.push(item);
  if (result.length >= limit) break;
}
```

为什么要按会话去重，而不是让同一段对话贡献好几条？因为相邻消息往往语义重复。三条来自同一个会话的片段，价值远低于三条来自不同时期的片段——后者才像「翻记录时想起来的几件事」。上限默认 3 条，与总字数 220 字的预算一起，决定了「她一次能想起多少」。

## 两路取并集，而不是只在一路为空时回退

最初写的是串联：FTS 有结果就不再扫描，只有 FTS 一条都不剩时才回落。看起来省了一次扫描，实际埋了静默漏召回：

```ts
let scored = scoreRows(searchByFts(...), ...);
if (scored.length === 0) {
  scored = scoreRows(searchByScan(...), ...);
}
```

FTS 只能证明「这些消息里有 3-gram」，不能证明「其他消息都没有 2-gram」。只要它在别处命中一条，扫描就被跳过，而那些只靠 2-gram 才能命中的消息永远不会出现。

一个具体例子：原文是「登录，报错」，查询是「登录报错」。3-gram 构造时去掉了标点，切出「登录报」「录报错」，但索引里的原文带着逗号，两个 gram 都不是原文子串，FTS 返回空；如果同一片历史里另有一条消息被 FTS 命中，扫描不执行，这条最该被想起的消息就被吞掉了。

修正分成两层：

1. 查询侧同时保留「去标点串」和「原始串」切出的 3-gram，让原文带标点、查询不带标点（或反过来）都有机会命中；
2. 召回侧不再互斥，两路都跑，按消息 id 取分数更高的一条合并。

```ts
const merged = new Map<string, Scored>();
const rows = [...scoreRows(searchByFts(...), ...), ...scoreRows(searchByScan(...), ...)];
for (const item of rows) {
  const old = merged.get(item.messageId);
  if (!old || item.score > old.score) merged.set(item.messageId, item);
}
const scored = [...merged.values()];
```

多扫 600 条的成本在毫秒级，而少一条召回是用户无感知的损失。**在召回层，宁可多跑一路，也不要用「另一路为空」当作「另一路不需要」的证据。**

## 失败也要能回落

FTS 查询外面包了一层 `try/catch`：表不存在、MATCH 语法异常、SQLite 版本不支持 trigram，全都在这里被吞掉，返回空数组并打一条警告。并集结构下，这一路失败不会影响扫描路的候选，降级是自然的。这个设计有个容易被忽略的好处：**降级不需要用户知道**。日志里有记录，界面上没有任何异常，最多是这一轮检索慢一点、命中范围小一点。

## 两路共用同一个出口

不管候选来自 FTS 还是扫描，都进同一个 `scoreRows`，都过同一套噪声词、同一道 `overlap >= 2` 门槛、同一个摘录函数、同一个会话去重。

这一点比具体参数更重要：如果给 FTS 路单独写一套打分，两条路的结果就会长得不一样，用户会看到「换了句话问，格式都变了」。混合检索的价值在于把「怎么找」和「怎么排」解耦——前者可以替换，后者必须唯一。
