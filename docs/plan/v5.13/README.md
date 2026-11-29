# v5.13 计划：情绪与关系归她所有

> 主题：情绪状态、情绪流水、关系等级与共同里程碑从「每助手一份」改为「每个形象一份」
> 范围：数据库 v64、情绪/里程碑服务、提示词读取、API 与面板、备份、报告、测试
> 版本：v5.13.0（`LATEST_SCHEMA_VERSION` 63 → 64，备份 schema 9 → 10）

## 1. 为什么改

v5.12 已确认层级模型：

```
操作者
  └─ 形象（她）：自我、记忆、关系、对全局的观察
       └─ 助手：人格、提示词、工具
            └─ 对话：消息、任务、产物
```

但情绪与关系仍按 `assistant_id` 存储：在 A 助手积累的亲密度、信任度与关系等级，切到 B 助手会变成另一份状态。这与「她对操作者的关系只有一份」直接冲突，也是 v5.12 发行说明登记的已知边界。

v5.13 把归属统一到 `selfKey = settings.avatarModelId`，与 v5.8–v5.12 的自我域完全一致：换形象才是另一个「她」，换助手不是。

## 2. 实施状态（2026-11-29）

- M1–M5 代码已落地：v64 迁移、仓储/服务/提示词、API 与面板、备份 schema 10、关系报告。
- 已通过：`pnpm check`、`pnpm selftest`（15/15）、`pnpm eval:self`（14/14）、E2E `relationship-v20`（3/3）、`@wbfm/database test`、`@wbfm/core test`、`@wbfm/web test`。
- 发行说明：`docs/roadmap/v5.13.0-release-notes.md`；版本号已同步到 5.13.0。
- 详细清单见 `tasks.md`。

## 3. 归属决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 归属键 | `selfKey = settings.avatarModelId`；助手不再是关系主体 |
| D2 | 状态表 | 新表 `self_emotion_states(self_key PK, state_json, updated_at)`，替代 `assistant_emotion_states` |
| D3 | 事件流水 | `emotion_events` 增加 `self_key` 归属；`assistant_id` 降为来源，可空、助手删除置空 |
| D4 | 里程碑 | `relationship_milestones` 增加 `self_key` 归属；`UNIQUE(self_key, milestone_key)`；`assistant_id` 仅记来源 |
| D5 | 迁移合并 | 多助手旧状态取复合分最高的一条；里程碑同 key 取最早一次 |
| D6 | 读取口径 | 提示词情绪块、关系等级、称呼闸门、检查点、里程碑全部读当前 selfKey |
| D7 | 写入口径 | 回合/剧情事件仍带 `assistantId`，只作来源，不参与归属 |
| D8 | 重置语义 | 重置清空当前形象的整份情绪、事件与里程碑，不再只清一个助手 |
| D9 | API | 新增 `/api/self/emotion`、`/api/self/milestones`；助手事件路由保留用于来源 |
| D10 | 备份 | `emotion.json`/`relationshipMilestones.json` 改按 selfKey 导出；旧档仍可恢复 |

## 4. 迁移口径

- 旧 `assistant_emotion_states` 每助手一行，新表只留一行；按 `0.6×亲密度 + 0.4×信任` 取最高分，同分取 `updated_at` 最新。
- 合并时 `highestLevelEver`、`levelFloor` 取所有旧行的最大值；`recentEvents` 合并后按时间倒序截断；`updatedAt` 取最大。
- 旧情绪事件全部回填当前 selfKey，保留原 `assistant_id` 作为来源。
- 旧里程碑按 `milestone_key` 去重，取 `achieved_at` 最早一条（同时间取 id 最小），id 重写为 `milestone:${selfKey}:${key}`。
- selfKey 从 `settings_kv` 的 `voice` JSON 读取 `avatarModelId`；缺失或非法回落 `DEFAULT_AVATAR_MODEL_ID`。

## 5. 里程碑

| 里程碑 | 内容 | 交付 |
|---|---|---|
| M1 | 迁移 v64 + 仓储改 selfKey | `v064-*.ts`、`emotion/*-repo.ts`、`relationship-milestone-repo.ts` |
| M2 | 情绪服务与提示词读全局 | `emotion-service.ts`、`emotion-gate.ts`、`turn-context-assembly.ts`、`assembly/prompt.ts` |
| M3 | 里程碑服务与检查点全局化 | `milestone-service.ts`、`scheduler`、`/api/self/milestones` |
| M4 | API/面板/形象表情改全局 | `/api/self/emotion`、`emotion-panel`、`emotion-detail-view`、`use-emotion-expression` |
| M5 | 备份、关系报告、测试收口 | `export.ts`、`restore-emotion.ts`、`restore-milestones.ts`、报告、单测/自测 |

## 6. 兼容与风险

- 旧备份归档（schema ≤9）仍可恢复：`emotion.json` 条目缺 `selfKey` 时按当前形象归入，多助手条目按同一合并规则收敛为一份。
- 旧归档恢复不覆盖本机已有 self 状态（沿用 `INSERT OR IGNORE`），事件逐条幂等补录。
- 多助手旧状态合并后，较弱助手的关系进度不再单独可见；这是「一份关系」的预期代价，发行说明需明示。
- 删除助手不再删除她与操作者的情绪/里程碑，只把事件来源置空；这是归属改变后的预期行为。
- 关系报告从「按助手分桶」变为「她的一份关系」，助手明细只保留一行。
- 情绪开关 `emotionEnabled` 与助手 `expressionEnabled` 仍决定是否记录/注入；关系开关 `relationshipEnabled` 仍决定等级演算。

## 7. 验收

- `pnpm check`、`pnpm selftest`、`pnpm eval:self` 全绿。
- 新增迁移测试：两助手旧数据 → 一行 self 状态、事件全归 self、里程碑按 key 去重。
- 新增服务测试：A 助手记录后 B 助手读到同一状态；重置后 A/B 都归零；里程碑全局评估一次。
- 新增备份测试：新档按 selfKey 往返；旧档 `assistantId` 条目可恢复。
- 面板不再要求选择助手，事件列表显示来源助手名。
- 发行说明写明「换助手不再换关系，换形象才换关系」。
