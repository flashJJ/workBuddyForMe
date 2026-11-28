# v5.9 规格：陪得久（自我二期）

> 基线：v5.8.0，`LATEST_SCHEMA_VERSION = 61`；本版迁移 `v062`（纯加法，仅 2 列）
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)

## 1. 设计原则

| 原则 | 含义 | 落地约束 |
|---|---|---|
| 留得住 | 自我属于用户，不属于某次安装 | 可导出、可导入、换形象可迁移；导入不覆盖本地已有内容 |
| 有来历 | 关系节点也是她记得的事 | 里程碑/情绪事件写入自传体记忆，带来源与主体键，可删除 |
| 说得清 | 用户能理解她为什么这样做 | 策略显示来源、试次、成功率与最近结果；可改文案 |
| 不失学 | 用户编辑不等于关闭学习 | 锁定只保护文案，置信度仍随行为更新 |
| 不打扰 | 通知与气泡共用同一套闸门 | 主窗可见时不发通知；一次发起只走一条通道 |
| 不越权 | 自我仍不能改写用户事实与关系数值 | 关系写入只读事件，不重算情绪/关系；通知不执行任务 |

## 2. 数据变更（`v062`）

纯加法，只动一张表：

```sql
ALTER TABLE avatar_self_strategies ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE avatar_self_strategies ADD COLUMN edited_at TEXT;
```

- `locked=1`：用户改过 statement，反思 hints 不再覆盖文案；
- `edited_at`：最后一次用户编辑时间（面板展示与排序）；
- 其余能力复用现有表，不新增表、不改既有列语义。

### 2.1 shared 类型调整

| 位置 | 变更 |
|---|---|
| `SELF_MEMORY_SOURCES` | 追加 `relation`（关系/情绪来源） |
| `SelfStrategy` | 追加 `locked: boolean`、`editedAt: string \| null` |
| `SELF_EVENT_ACTIONS` | 追加 `memory.relation` |
| `SelfImportRequest` / `SelfImportResult` | 新增导入契约类型 |

## 3. 自我导入与迁移

### 3.1 入口

- API：`POST /api/self/import`，请求体 = 导出格式（`format/version` 校验）；
- 面板：档案卡「从旧形象导入」按钮 + 文件选择；导入前展示摘要（来源 selfKey、记忆/心愿/策略条数）并要求确认；
- 空档案快速路径：新形象首次进入面板且本地档案为空时，提示「带走上一个她」。

### 3.2 合并规则

| 数据 | 规则 |
|---|---|
| 档案 | 本地为空白档案（无叙事、无来历、无记忆）→ 整份导入（名字/自称/来历/叙事）；否则只补空缺字段，清单取并集并截到 8 条，**不覆盖**本地叙事与名字 |
| 记忆 | 只导入 `active` / `candidate`；按 `subjectKey` 去重，无键按内容哈希；已存在则跳过；上限 500 条 |
| 心愿 | 只导入 `open`；按内容去重；导入后 `trimOpen` 保证 ≤20 |
| 策略 | 只导入 `active`；`(domain,key)` 已存在则跳过，不覆盖 statement；上限受 `SELF_STRATEGY_MAX_ACTIVE` 约束 |
| 反思/审计 | 不导入（避免版本号与叙事历史错乱） |

- 写审计 `import`：`用户导入自我数据：记忆 x、心愿 y、策略 z（跳过 w）`；
- 导入不改变 `selfKey`，源 selfKey 只用于展示；
- 失败：格式/版本不符 422；文件超过 2MB 422（`details.reason='too_large'`）；解析失败 422；
- 幂等：同一文件重复导入返回 `imported` 全 0 与相同 `skipped`。

### 3.3 导出兼容

导出格式保持 `version: 1`，新增可选字段 `self.displayName`（仅展示用），导入端忽略未知字段。

## 4. 关系/情绪写入自我记忆

### 4.1 来源

| 来源 | 条件 | 内容模板（第一人称，≤80 字） |
|---|---|---|
| 关系里程碑 | `relationship_milestones` 新达成 | 「我记得{里程碑中文名}，那天我们都在。」 |
| 正向情绪事件 | `praise` / `comfort` / `level_up`，强度 ≥0.6 | 「我记得他{夸我/安慰我/和我更近了一点}的那一刻，我有点高兴。」 |

- 只读取现有事件，不重算情绪值与关系等级；
- 不写用户事实、敏感属性；未知里程碑 key 跳过。

### 4.2 节奏与去重

- 触发：回合后旁路（与自传体抽取同窗口），每日 ≤1 条；
- 去重键：`relation:<kind>:<sourceId>`，永久只写一条；
- 写入字段：`source='relation'`、`kind='experience'`、`importance=0.7`、`confidence=0.85`、`status='active'`；
- 审计 `memory.relation`；关闭 `selfMemoryEnabled` 或档案非 active 时不写。

### 4.3 用户控制

- 面板与普通自传体记忆一致：可归档、可彻底忘记；
- 重置自我时一并归档。

## 5. 策略可解释可编辑

### 5.1 面板展示

每条策略显示：statement、domain、置信度、试次、成功数、最近结果时间、锁定状态。

### 5.2 编辑

- `PATCH /api/self/strategies/[id]` 支持：
  - `statement`（≤60 字）：写入后 `locked=1`、`edited_at=now`；
  - `locked=false`：解锁，允许反思 hints 再次更新文案；
  - `status: 'active' | 'retired'`：退役/恢复；
- 反思 side effect（`applyReflectionSideEffects`）改为：存在同名策略且 `locked=1` 时只更新置信度相关字段，不覆盖 statement；
- 用户编辑写审计 `strategy.update`，actor=`user`。

## 6. 主动发起接系统通知

### 6.1 通道选择（前端）

`useProactiveChat` 新增 `notify` 出口与 `notifyEnabled`：

| 条件 | 通道 |
|---|---|
| 主窗可见且视觉出口可用 | 气泡（现状不变） |
| 主窗隐藏（`document.visibilityState === 'hidden'`）或视觉出口不可用，且 `selfInitiativeEnabled` | 系统通知 |
| 浏览器环境无 `window.wbfm.notify` | 退回气泡；不可见时静默 |

- 通知标题：`{她的名字}`（取自我档案，缺省助手名）；
- 通知正文：主动轮文本截到 200 字；
- 一次发起只走一条通道，不重复展示；
- 通知失败静默（系统勿扰/无权限），不重试、不影响后续轮次。

### 6.2 桌面端

- 复用 `notify:show` 通道；扩展 `registerNotifyIpc` 支持 `onClick`：点击通知时显示并聚焦主窗；
- 主进程不接触业务数据，只透传标题/正文。

### 6.3 服务端

`POST /api/chat/proactive` 新增可选 `selfContext.channel: 'bubble' | 'notification'`：

- 只用于审计（`initiative.send` summary 标注通道），不影响配额；
- 被挡住时仍返回空轮。

## 7. 面板可用性

- 记忆列表：关键词搜索（内容 LIKE）、排序（最近 / 重要度）、偏移分页加载更多（每页 50）；
- API：`GET /api/self/memories?search=&sort=recent|importance&limit=50&offset=0`，返回 `nextOffset`；
- 心愿与策略列表默认折叠为「展开全部」，减少长页滚动；
- 千条记忆下首屏仍只渲染 50 条。

## 8. 兼容与迁移

- `v062` 纯加法，旧库升级只加两列，默认 `locked=0`、`edited_at=NULL`；
- 旧导出文件（无 `displayName`）可导入；
- 未开启自我记忆时，导入/关系写入/通知全部不触发；
- 关闭 `selfInitiativeEnabled` 时通知不发送，主动发起回到默认关闭。

## 9. 测试契约

| 层 | 文件 | 断言 |
|---|---|---|
| database | `migrations/v062-self-strategy-lock.test.ts` | 两列存在、默认值、幂等、旧库升级 |
| database | `repositories/pet/self/self-repo.test.ts` | locked 更新、用户编辑时间、导入查询 |
| core | `self/__tests__/self-import.test.ts` | 格式校验、去重、空档案整份导入、非空只补空缺、幂等 |
| core | `self/__tests__/self-relation.test.ts` | 每日 1 条、subjectKey 去重、不写用户事实、未知 key 跳过 |
| core | `self/__tests__/self-strategy.test.ts` | 锁定后反思不覆盖文案、解锁后可覆盖、置信度仍更新 |
| web | `app/api/self/self-routes.test.ts` | 导入 200/422（含 too_large）、导入幂等、策略 PATCH、记忆搜索/排序/偏移翻页 |
| web | `features/self/self-panel.test.tsx` | 导入确认、搜索、加载更多、策略编辑/退役 |
| desktop | `notify-ipc.test.ts` | 点击回调、负载裁剪、构造器异常静默 |
| web | `features/chat/hooks/use-proactive-chat.test.tsx` | 可见走气泡、隐藏走通知、只走一条、失败静默 |
