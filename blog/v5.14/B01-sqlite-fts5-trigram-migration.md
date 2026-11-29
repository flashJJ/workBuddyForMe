# 给中文消息检索加 FTS5 trigram：索引、回填与三个触发器

跨会话「翻旧账」这件事，最早的实现是直白的：捞出最近 90 天、最多 600 条消息，逐条算 2-gram 重合度排序。会话短的时候很好用，长会话用户就露馅了——他攒下的消息远超 600 条，更早那部分相关的话直接扫不到。

这一版给消息加了全文索引。选择 FTS5 的 `trigram` 分词器，而不是默认的 `unicode61`，原因和一个细节有关：中文没有空格。

## 默认分词器在中文上会失手

`unicode61` 按「连续的字母/数字」切词。对英文没问题，对中文就是一整段连续汉字被当成**一个 token**：

```
"我昨天跟你说的预算方案"  →  一个 token
```

用户搜「预算」，词表里根本没有这个词，MATCH 永远空。业界常见的补救是写入前归一化——把汉字逐字拆开、用空格连起来再交给 `unicode61`：

```
"我 昨 天 跟 你 说 的 预 算 方 案"
```

这条路在别处已经在用，代价也清楚：索引列里存的不再是原文；写入侧和查询侧必须永远共用同一套归一化规则，任何一边改了都得全表重建；而且归一化会丢掉一部分原始信息，排查「为什么这条没命中」时，索引内容和用户看到的话对不上。

`trigram` 绕开了整个问题：它按每 3 个连续字符建索引，直接在原文上工作，不需要分词，也不需要双侧归一化。代价是查询至少要 3 个字符——这个边界后面单独说。

## 建表：内容列加一个不进索引的 id

```sql
CREATE VIRTUAL TABLE messages_fts USING fts5(
  content,
  message_id UNINDEXED,
  tokenize = 'trigram'
);
```

第一版只有 `content` 参与索引，`message_id` 标成 `UNINDEXED`：它只是回表用的关联键，让它进索引既浪费空间，又会被用户的搜索词误匹配到。

第一版为什么不直接用 FTS 表的 `rowid`？因为 `rowid` 不是稳定标识。数据库执行一次 `VACUUM` 整理碎片，行就可能被重排，`rowid` 跟着变，索引于是指回别的消息。用 `message_id` 存真实主键，再 `JOIN messages m ON m.id = messages_fts.message_id`，行怎么挪都对得上。

## 回填放在迁移里

新建的空索引对老库毫无用处，存量消息必须在迁移里灌进去：

```sql
INSERT INTO messages_fts(content, message_id)
SELECT content, id FROM messages;
```

回填放在建表之后、建触发器之前，顺序不能反。反过来写的话，回填的 `INSERT ... SELECT` 虽然读的是 `messages` 而不是写它，不会真的触发双写，但代码读起来就得先想清楚「这条语句到底会不会触发自己」。先回填、后挂触发器，语义最直白：历史数据一次性搬完，之后的新增由触发器接管。

## 三个触发器，覆盖增删改

```sql
CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(content, message_id) VALUES (new.content, new.id);
END;

CREATE TRIGGER messages_fts_au AFTER UPDATE OF content ON messages BEGIN
  DELETE FROM messages_fts WHERE message_id = old.id;
  INSERT INTO messages_fts(content, message_id) VALUES (new.content, new.id);
END;

CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
  DELETE FROM messages_fts WHERE message_id = old.id;
END;
```

三个地方值得停一下：

**更新触发器限定 `OF content`。** 消息表还有其他列会被频繁改动（比如重新生成时的状态位），如果监听整行，每次非内容更新都要删一条再插一条索引，白白放大写开销。限定列之后，只有正文真的变了才重建。

**更新是「先删再插」。** 写成 `UPDATE messages_fts SET content = new.content WHERE message_id = old.id` 同样能跑，但删掉再插入不依赖 FTS5 对单列更新的内部行为，结果最可预测；顺带让三个触发器的形态统一——都只用 `INSERT` 和 `DELETE`，读的人不需要额外确认某个语句在虚表上是否被支持。

**删除按 `message_id` 删。** 这就是 `UNINDEXED` 列的价值：不用知道 `rowid`，也不用担心 `rowid` 已经漂移。

## 后来：external content + rowid

第一版上线后，真正的瓶颈出现在删除：FTS5 不能给 `UNINDEXED` 列建索引，`DELETE ... WHERE message_id = old.id` 只能全表扫描；删一个长会话会逐行扫索引，把写事务阻塞到秒级。

后续迁移换成了 external content：

```sql
CREATE VIRTUAL TABLE messages_fts USING fts5(
  content,
  content = 'messages',
  content_rowid = 'rowid',
  tokenize = 'trigram'
);

CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content)
  VALUES ('delete', old.rowid, old.content);
END;
```

索引不再复制正文，查询按 `m.rowid = messages_fts.rowid` 回读 `messages.content`；删除和更新按 rowid 定位，单条 O(1)。

代价是重新依赖 rowid 稳定。应用不对 `messages` 执行 VACUUM；如果未来引入 VACUUM，必须先重建索引。这是一个明确的取舍：**先用安全的关联键跑通，等性能证据出现，再换成 rowid，并把约束写进迁移注释。**

## 迁移要能重跑

这套 DDL 全是「删了重建」的形态，所以它的幂等策略也很直接：

```ts
db.exec('DROP TRIGGER IF EXISTS messages_fts_ai');
db.exec('DROP TRIGGER IF EXISTS messages_fts_au');
db.exec('DROP TRIGGER IF EXISTS messages_fts_ad');
db.exec('DROP TABLE IF EXISTS messages_fts');
```

先删触发器、再删表、再建表回填。如果迁移在中途失败（比如磁盘满），下次启动从头再来一遍，结果和第一次成功时完全一致。没有「部分回填」这种中间状态需要收拾。

反过来，如果写成 `CREATE VIRTUAL TABLE IF NOT EXISTS` 再 `INSERT`，第二次执行就会把每条消息灌两遍，检索结果里出现重复条目——这类 bug 在开发机上几乎看不出来，只有用户升级两次才会遇到。

## 派生索引不进备份

`messages_fts` 是纯派生数据，和消息正文一一对应。放进备份只会让归档变大，恢复时还要额外处理两份数据不一致的情况。

所以备份格式没变。恢复消息之后，索引怎么回来？靠触发器——恢复流程是往 `messages` 表里批量插入，`AFTER INSERT` 触发器自然会把每一行写进 FTS 表。派生数据由源数据自动重建，这是最省心的关系。

如果哪天真需要重建（比如分词器换了），做法也现成：删表、建表、`INSERT ... SELECT`，和迁移里那段一模一样。

## 一个容易忽略的查询侧前提

索引建好只是第一步。`trigram` 要求 MATCH 的表达式里每一项长度 ≥3，短于这个长度的项在索引上没有可命中的对象，写了也是空结果。所以检索层必须先把用户的话切成合法的 3-gram，并且能识别出「这句话太短、根本切不出 3-gram」并绕道走。这是查询构造的活，与索引本身无关，但少了这一步，索引建得再对也查不出东西。

单看索引本身，结论很朴素：选一个和语言匹配的分词器，用真实主键回表，把维护交给触发器，把重建写成可重跑。全文索引的坑大多不在建表语句，而在「数据怎么持续保持一致」。
