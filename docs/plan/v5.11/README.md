# v5.11 计划：她的自我跟着她走

> 主题：自我数据进备份轨 + 日期提醒产出后提交
> 范围：`packages/core/src/backup`、`packages/shared/src/backup*`、日期提醒 claim 契约
> 数据库：无迁移（`LATEST_SCHEMA_VERSION` 保持 63）

## 背景

v5.10 发布后排查发现两处缺口：

1. 备份 events 轨已含长期记忆、关系里程碑、角色卡与会议，但自我域（档案、自传体记忆、心愿、反思、策略、纪念日）完全没有进档。换机恢复后「她记得的日子」与「她是谁」会消失，而关系里程碑还在，数据割裂。
2. 纪念日提醒在 claim 阶段就写「今年已提醒」与审计。用户恰好打字触发 abort 或模型失败时，额度被消耗但一句话都没说出口，`leadDays=0` 的当天提醒会永久丢失。

## 里程碑

| 里程碑 | 内容 | 交付 |
|---|---|---|
| M1 | 导出：`serializeSelfTrack` 生成 `self.json`，manifest 增加 6 个计数 | `export-self-track.ts` |
| M2 | 恢复：`restoreSelfTrack` 按表落库，档案按 `self_key` 幂等 | `restore/tracks/self/` |
| M3 | 预检与核对：precheck 计数、events 轨核对口径、恢复 warning | `restore-precheck.ts`、`restore-verification.ts` |
| M4 | 日期提醒产出后提交：claim 返回 `commit`，route 在非空 delta 后提交 | `commit-after-success.ts` |

## 关键决策

- **不升备份 schema 版本**：`self.json` 是 events 轨的可选负载，旧归档缺文件按空数组处理，与 v2.20/v2.21 的加法负载一致。
- **审计不入档**：`avatar_self_events` 是诊断流水，时间线由档案/里程碑/日期/记忆聚合，不依赖审计。
- **档案按 `self_key` 幂等**：目标库已有同形象档案时跳过，不覆盖本机自我。
- **其余表保留 id**：与 `memories.json` 一致，`INSERT OR IGNORE`；跨机 id 冲突时跳过该行。
- **日期提醒两阶段**：claim 只做资格判定；`commit()` 才写年度标记与 `date.remind` 审计。空轮、abort、上游错误都不提交，额度留给下一次心跳。
- **恢复提示**：备份含自我档案时，precheck 与恢复结果都提示「需在设置中选择对应形象」。

## 兼容与风险

- v5.10 及更早归档无 `self.json`：恢复跳过，行为不变。
- 自我数据按形象归属（`selfKey = avatarModelId`）：目标机没有对应形象时数据仍在库中，切换形象后生效；已有 warning 说明。
- 日期提醒的日额度依赖 `date.remind` 审计：未提交时同一天可重复 claim，最多导致一次额外的模型调用，不会重复标记年度。

## 验证

- `pnpm check`：类型、lint、行数、结构、循环、MSW、回归引用全绿。
- `pnpm selftest`：14 个场景（新增 `[日期提交]`）。
- core 备份 21 文件 85+5 测试、自我 21 测试、web 主动轮 6 测试。
- `restore-self.test.ts` 覆盖：全链路往返、执行幂等、档案不覆盖、非法行跳过、增量过滤、损坏 JSON。
