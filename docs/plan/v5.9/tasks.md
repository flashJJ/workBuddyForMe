# v5.9 任务：陪得久（自我二期）

> 勾选即代表完成并有测试/验收证据；M0 未冻结前不动代码。
> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)

## M0 决策与契约冻结

- [x] D1 首版范围：导入/迁移、关系写入、策略可编辑、通知通道 + 面板可用性
- [x] D2 存储：`v062` 纯加法，仅策略 `locked` / `edited_at`
- [x] D3 导入口径：按 selfKey 合并、subjectKey/内容去重、不覆盖本地 active 与叙事
- [x] D4 迁移体验：空档案整份导入；非空只补空缺；导出格式保持 v1
- [x] D5 关系写入：里程碑 + 高置信正向事件；每日 ≤1；不改写情绪/关系
- [x] D6 策略编辑：锁定保护文案、不保护置信度；可解锁
- [x] D7 通知通道：主窗隐藏/无视觉出口时发通知；同配额与静默；一次一条通道
- [x] D8 面板可用性：搜索、排序、偏移翻页加载更多、默认折叠
- [x] D9 质量口径：`eval:self` 扩展导入/关系/通知；真实模型人工
- [x] 冻结 `spec.md` / `contracts.md` / 本文

## M1 数据层

- [x] `packages/database/src/migrations/v062-self-strategy-lock.ts`（两列，幂等）
- [x] `runner.ts` 注册 62，`LATEST_SCHEMA_VERSION = 62`
- [x] `v062` 迁移测试：列存在、默认值、重复执行、v61 旧库升级
- [x] shared：`SelfMemorySource` 加 `relation`；`SelfStrategy.locked/editedAt`；`SelfImportPayload/Result`；`memory.relation`
- [x] shared 常量：导入上限、分页、关系门槛、策略文案上限
- [x] 仓储：策略 locked/editedAt 读写；记忆搜索/排序/偏移分页查询
- [x] 仓储测试：锁定、搜索分页、导入去重查询
- [x] 验收：database typecheck + 定向测试通过；48 个迁移测试版本断言同步到 62

## M2 导出、导入与迁移

- [x] `packages/core/src/self/import/self-import.ts`：格式/版本/大小校验、字段裁剪
- [x] `packages/core/src/self/import/self-import-apply.ts`：空档案整份导入、非空补空缺、去重与上限、审计 `import`
- [x] `POST /api/self/import`（422 格式/版本/超大、幂等）
- [x] 面板：档案卡「从旧形象导入」+ 摘要确认 + 结果提示
- [x] core 测试：格式校验、整份/补空缺、去重、幂等、上限（6 例）
- [x] web 路由测试：422、幂等、导入计数
- [x] 验收：同文件导入两次第二次全跳过；本地叙事不被覆盖

## M3 关系/情绪写入

- [x] `packages/core/src/self/relation/self-relation.ts`：来源选择、模板、每日上限、subjectKey 去重
- [x] 回合后旁路接线（与自传体抽取同窗口，独立失败）
- [x] 审计 `memory.relation`；关闭/暂停时不写
- [x] core 测试：每日 1 条、去重、强度门槛、未知 key 跳过、不改情绪数值（6 例）
- [x] 验收：构造里程碑后只写 1 条；同日第二次不再写

## M4 策略可解释可编辑

- [x] 策略仓储/服务：statement、locked、editedAt、退役/恢复
- [x] 反思 side effect：`locked=1` 时不覆盖 statement，只更新置信度
- [x] `PATCH /api/self/strategies/[id]` 扩展入参（statement/locked/status）
- [x] 面板：策略行内编辑、锁定/解锁、退役/恢复、展示锁定状态
- [x] 测试：锁定保护、解锁恢复、置信度仍更新、审计 actor=user（4 例）
- [x] 验收：用户改文案后手动反思不覆盖；解锁后反思可覆盖

## M5 主动发起接系统通知

- [x] 桌面：`registerNotifyIpc` 支持 `onClick` 聚焦主窗；主进程接线
- [x] 前端：`useProactiveChat` 增加 `notifyEnabled` / `onNotify`，按可见性选通道
- [x] 通知标题取自我档案名字，正文截 200 字；失败静默
- [x] 服务端：`selfContext.channel` 写入 `initiative.send` 审计
- [x] 测试：desktop click（3 例，含无 on 降级）、渲染端可见/隐藏分流、只走一条、失败静默
- [x] 验收：主窗隐藏时只收到一条通知；恢复后无重复气泡

## M6 面板可用性

- [x] `GET /api/self/memories` 支持 `search` / `sort` / `offset`，返回 `nextOffset`
- [x] 记忆列表：搜索框、排序、加载更多
- [x] 心愿默认折叠，展开后保持操作
- [x] 测试：搜索参数、排序、偏移翻页、空结果
- [x] 验收：记忆列表按 50 条分页，搜索与排序走服务端

## M7 评测与收口

- [x] `scripts/eval/eval-self.mjs` 扩展：导入幂等、记忆搜索分页、关系 fixtures
- [x] fixtures 更新：`relation-samples.json`
- [x] 门禁：`pnpm check`、`pnpm selftest`（7/7）、`pnpm eval:self`（12/12）、core 381/2220、database 97/358、web 346/1662、desktop 通过
- [x] 文档：版本总结、发行说明、blog 3 篇、路线图与 plan 索引更新
- [x] 提交与推送：`477ef6b5`、版本号同步 `36695f94`，只推工蜂 `tencent`
- [x] 发布：`v5.9.0` tag（2026-11-28 已打并推工蜂 `tencent`）
