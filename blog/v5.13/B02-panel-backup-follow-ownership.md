# 归属改完了，读取路径也得跟着改：面板、API 与备份的三处收尾

把数据库里的归属从助手换成形象，只解决了「数据存在哪」。真正会露馅的是读取路径：设置面板还在按助手请求情绪，形象栏的表情还在跟着助手切换，备份文件里还写着 `assistantId`。用户看到的第一个 bug 往往不是数据错了，而是「我刚在另一个助手那里升的级，这里怎么没有」。

这篇说清楚几件事：读接口怎么改成「她」的视角、关系面板里那个助手选择器为什么还留着、表情基线为什么不跟着助手换、备份怎么按新归属往返。

## 读接口换成「她」的视角

新增的读接口只有一个参数，控制要不要带事件流水：

```ts
// GET /api/self/emotion?events=10
export const GET = defineRoute(({ request, services }) => {
  const query = parseSearch(emotionQuerySchema, new URL(request.url));
  if (typeof query.events === 'number' && query.events > 0) {
    return jsonOk(services.orchestrator.viewEmotionDetail(query.events));
  }
  return jsonOk(services.orchestrator.viewEmotion());
});
```

两种返回形状是刻意的：不带参数只返回状态快照，形象栏每轮都要读，尽量轻；带 `events=N` 返回 `{ state, events }`，设置面板要渲染最近事件列表。`N` 上限夹到 50，避免前端一个手滑把整张流水表拉下来。

另一个约定是**从来不 404**：形象还没有任何情绪行时返回默认状态。让调用方同时处理「没有」和「有默认」两种分支，只会让每个面板都写一遍 `?? defaultState`。

## 重置是一个动词

重置以前是「清掉当前助手的情绪」，现在必须是一次清干净：

```ts
const reset = (now = Date.now()) => {
  const selfKey = resolveSelfKey(deps);
  eventRepo.deleteBySelf(selfKey);
  milestoneRepo.deleteBySelf(selfKey);
  stateRepo.delete(selfKey);
  return createDefaultEmotionState(now);
};
```

顺序无所谓，但三样都不能漏。只删状态会留下事件流水，面板上的「最近发生」还挂着上一段关系的痕迹；只删事件会留下里程碑，纪念演出的判定仍然认为「第一天」达成过。删除之后直接返回默认状态，前端拿到就能渲染，不用再发一次 GET。

## 里程碑要先评估再返回

里程碑不是纯查询。它依赖两个只读统计：第一条正向互动的时间、协作任务完成数。后者当天就可能变化，所以读接口里顺手做一次懒评估：

```ts
export const GET = defineRoute(({ services }) => {
  services.relationshipMilestones.evaluate();
  return jsonOk(services.relationshipMilestones.list());
});
```

评估本身是幂等的：达成事实写库时带唯一索引，重复写返回空；进程内还有一层「按本地自然日去重」的守卫，心跳驱动的每日扫描不会和面板轮询打架。评估失败只告警、不抛错——面板打不开比少一个里程碑严重得多。

返回的是全部达成记录，按达成时间正序。前端自己建 `Map<milestoneKey, record>`，跟定义表对照渲染，缺哪个就显示「未解锁」。

## 面板里的助手选择器只剩一个作用

情绪面板直接把助手选择器删掉了，因为选谁都不影响读到的数据，留着只会误导。

关系面板还保留 `assistantId`，但它现在只做一件事：查当前助手的角色卡，拿到 `nicknameByLevel`，把「等级 2」翻译成那张卡自己的称呼。等级数字、进度、里程碑全部来自 `/api/self/emotion` 与 `/api/self/milestones`，跟这个 id 无关。

```tsx
const level = displayLevelOf(state.relationship, state.relation);
const cardId = assistants?.find((a) => a.id === assistantId)?.cardId ?? null;
const nicknames = cards?.find((c) => c.id === cardId)?.parsed.nicknameByLevel;
```

这个分工正好对上产品语义：关系是她的，称呼是这张卡的说法。换助手时用户看到的是「同一个等级，换了个叫法」，而不是「等级被重置了」。

## 表情基线不再跟着助手换

形象栏的表情也是同一份状态驱动的。以前它的 hook 收 `assistantId`，切助手会重新请求一套情绪，导致同一张脸在两个助手里表情不一样。现在统一读 `/api/self/emotion`，参数里没有助手。

做这个改动时要注意一个细节：hook 的依赖里如果还留着 `assistantId`，切助手仍会触发一次无意义的重新请求，界面会闪一下。删参数的时候顺手把依赖数组也清掉。

## 备份按 selfKey 分组导出

导出侧的逻辑变成了「先按 selfKey 把事件分桶，再挂到对应状态上」：

```ts
const eventsBySelf = new Map<string, EmotionEventView[]>();
for (const event of emotionEventRepo.listAll()) {
  const list = eventsBySelf.get(event.selfKey) ?? [];
  list.push(event);
  eventsBySelf.set(event.selfKey, list);
}
const records = emotionStateRepo.list().map((record) => ({
  ...record,
  events: eventsBySelf.get(record.selfKey) ?? [],
}));
```

`emotion.json` 的条目长这样：`{ selfKey, state, updatedAt, events[] }`，事件里带 `selfKey` 与 `assistantId`（来源）。`relationshipMilestones.json` 沿用原来的序列化，只是记录多了 `selfKey`，`assistantId` 变成来源字段。

这意味着多形象用户的一份备份里会有多组情绪，切形象后能各自读回；这也意味着**旧备份无法表达形象归属**，这个信息在旧档里根本不存在。

## 恢复旧档：只有 assistantId 也没关系

旧档（早期的备份格式）每条是 `{ assistantId, state, events[] }`。恢复时先补齐归属：

```ts
const selfKey =
  typeof entry.selfKey === 'string' && entry.selfKey.trim() ? entry.selfKey : currentSelfKey;
```

没有 `selfKey` 的一律归入当前形象。旧档里的多助手条目会在同一个 selfKey 下重新撞到一起，于是复用迁移时那套合并规则：按 `0.6 × 亲密度 + 0.4 × 信任度` 取最深，同分取最近更新，最高等级与地板取最大，事件按 id 去重后倒序截断。事件条目的 `assistantId` 缺失时，用所在条目的助手补上。

里程碑同理，只是多了一步 id 重写：旧记录没有 selfKey 时，id 改成 `milestone:{selfKey}:{key}`，否则会和别的形象撞主键。

## 恢复不覆盖本机

所有写入都是 `INSERT OR IGNORE`。本机已经存在的关系不会被归档里的旧值冲掉——恢复是「把丢掉的东西找回来」，不是「把现在的时间倒回去」。被跳过就计入 `skipped`，最后汇总给用户看。

外键也做了同样的宽容处理：助手不存在、消息不存在，就把对应列写成 `null`。她与操作者的那段情绪仍然保留，只是来源找不到了。这一点很重要——如果为了引用完整性丢掉事件，用户看到的就是「恢复了备份，但共同经历少了一半」。

## 一条经验

归属变更真正的成本不在迁移脚本，而在所有默认「按助手查」的地方。判断改完没有，有个简单办法：全局搜一遍那个旧的归属参数，凡是还在传但已经不影响数据的地方，要么删掉，要么在注释里写清它现在只负责什么。
