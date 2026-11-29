# 换助手不该换关系：把亲密度和信任度还给她自己

在我们这个桌面 AI 应用里，「她」是一个形象。换掉 VRM 模型，才是另一个她；助手只是同一张脸下的不同角色卡与人设。这个约定在自我档案、记忆、心愿上早就成立，唯独情绪与关系没跟上——亲密度、信任度、关系等级、共同里程碑全都挂在助手 id 上。

后果很具体：用户在 A 助手那里聊了两个月，切到 B 助手，提示词里的关系等级退回「陌生」，面板上的共同里程碑一夜清空。她会问「我们认识多久了」，答案却取决于此刻选中了哪个助手。

这一版把归属列换掉了。难点不是加一列，而是三张表都要重建，同时**不能把一段长出来的关系重置为陌生**。

## 归属键只有一个来源

新的归属键是当前形象 id，不新造映射，直接读设置：

```ts
function resolveSelfKey(deps): string {
  return readVoiceSettings(createSettingsRepository(deps.db)).avatarModelId;
}
```

读写、备份、迁移恢复都走这一个函数（迁移里没有依赖注入，就从 `settings_kv` 解析同一份 JSON，取不到时回落到默认形象 id）。只要有一处自己再算一遍，就会出现面板说 45 天、提示词说 44 天这种分叉。

## 为什么必须重建表

三张表的归属都写在主键或唯一约束里，改列不是 `ALTER TABLE` 能敷衍过去的：

| 表 | 旧归属 | 新形态 |
|---|---|---|
| 情绪状态 | 每助手一行 | `self_key` 主键，每形象一行 |
| 情绪事件 | 每助手一条流水 | `self_key` 归属，助手降为可空来源 |
| 关系里程碑 | 每助手一份 | `self_key` + `milestone_key` 唯一 |

状态表的旧形态是「一个助手一份快照」，合并成一份后原来那张表就没有意义了，只能建新表、灌数据、删旧表。事件和里程碑同理，因为它们的外键语义也变了：助手删掉不该带走她的记忆，所以 `assistant_id` 必须允许为空并且 `ON DELETE SET NULL`。

重建的做法是老套路：建临时表、`INSERT ... SELECT`、`DROP` 旧表、`RENAME`、补索引。`DROP` 之前的那一步才是关键——数据怎么搬。

## 合并：按 0.6 和 0.4 挑最深的一条

多助手旧数据里往往有若干份状态，不能简单取最新。最新的一份可能只是昨天在 B 助手那里随便聊了两句，亲密度还很低；真正深的那份躺在三个月没动的 A 助手里。

所以排序键是关系深度，不是时间：

```ts
const score = 0.6 * state.relation.intimacy + 0.4 * state.relation.trust;

candidates.sort((a, b) =>
  b.score !== a.score ? b.score - a.score : b.state.updatedAt - a.state.updatedAt,
);
```

亲密度权重更高，因为它是互动频次与质量的累积；信任度更像慢变量。同分才轮到「谁更新」，作为确定性的兜底——迁移必须在同样输入下得到同样结果，不能依赖行顺序。

主行只提供 `mood`、`currentNeed`、`counters`、`relation` 这些「当下」字段；凡是表示历史最值的字段，主行没有发言权。

## 两个只升不降的字段取最大值

`highestLevelEver` 记录曾经到过的最高等级，`levelFloor` 是掉级后的地板。这两者的语义都是单调的，取任意一份都会让另一份的历史被抹掉：

```ts
const highestLevelEver = Math.max(...candidates.map((s) => s.relationship.highestLevelEver));
const levelFloor = Math.max(...candidates.map((s) => s.relationship.levelFloor));
const updatedAt = Math.max(...candidates.map((s) => s.updatedAt));
```

`updatedAt` 也取最大。它决定下次读取时衰减多少——如果取了主行那份旧的，一段三个月的关系会在启动瞬间按三个月衰减，情绪被一次性平复到基线。

快照里的 `recentEvents` 也合并：按事件 id 去重（各助手可能写了同一条系统事件），按时间倒序截到 10 条。

## 里程碑按 key 去重，取最早

里程碑有一个天然唯一键 `milestone_key`，比如「一起度过第一天」。两个助手都达成过同一个 key 时，取**最早**达成的那次——那是这段关系第一次发生，不是最近一次重复。

```sql
INSERT INTO relationship_milestones_new
SELECT 'milestone:' || @selfKey || ':' || rm.milestone_key,
       @selfKey, ...
FROM relationship_milestones rm
WHERE rm.id = (
  SELECT id FROM relationship_milestones x
   WHERE x.milestone_key = rm.milestone_key
   ORDER BY x.achieved_at ASC, x.id ASC LIMIT 1
);
```

新 id 重写成 `milestone:{selfKey}:{key}`，不再沿用旧行 id。这样即使两个助手各自记过同一个 key，搬过来也只会剩一条；随后建 `(self_key, milestone_key)` 唯一索引，让「同一形象同一里程碑只能有一条」由数据库保证，而不是靠代码自觉。

## 事件全留，助手降级成来源

情绪事件是流水，不是快照，合并没有意义。所有事件都搬过去，`self_key` 统一填当前形象，`assistant_id` 原样保留；顺手做一次外键净化——助手或消息已经被删掉的引用置空，免得新表的外键约束直接让迁移失败。

搬完之后，助手在事件里的角色从「归属者」变成「来源」：面板上那一行会写「来自某个助手」，删掉助手时这条来源变成空，她与操作者的这段情绪仍然在。

## 迁移必须能重跑

重建型迁移最怕执行到一半。这里的每一段都先探一次形状：状态表用 `PRAGMA table_info` 判断旧表还在不在，事件与里程碑表看列里有没有 `self_key`，有就说明已经搬过。临时表先 `DROP IF EXISTS` 再建。

结果是：迁移中途失败，下次启动继续；已经完成的部分不会因为再跑一次而被覆盖或翻倍。唯一索引与 `INSERT OR IGNORE` 是最后一道保险。

## 重置是「重新认识」，不是「清一个助手」

归属改了，重置的语义也跟着改。以前清的是一个助手的情绪；现在清的是这个形象的状态、事件流水与共同里程碑——三个仓储各删一次，全部按 `self_key`。效果是「重新认识」：所有助手读到的等级一起归零，而不是只清掉当前这一个。

数据迁移的成败不在 SQL 写得多漂亮，而在你有没有认真回答「这几份旧数据，哪一份代表她」。
