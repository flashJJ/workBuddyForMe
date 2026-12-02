# v6.3 M4 Tasks

## T1 会话 kind 与迁移

- [x] `shared/types/domain.ts`：`Conversation.kind?: 'work' | 'pet'`
- [x] `shared/schemas/chat/conversation.ts`：create 增 `kind`
- [x] `v067-conversation-kind.ts`：`kind` 列 + 索引；runner 注册
- [x] `v067-conversation-kind.test.ts`
- [x] `mapper/conversation.ts`：row + map（缺省 work）
- [x] `conversation-repo.ts`：create kind、`findPet`、list kind 过滤
- [x] `conversation-service.ts`：create(kind) 幂等、get/list 带 kind
- [x] `api/conversations/route.ts`：list/create kind
- [x] 批量更新迁移测试版本号 66 → 67
- [x] `pnpm --filter @wbfm/database test`

## T2 私聊提示词、工具与记忆隔离

- [x] `shared/schemas/pet/chat.ts`：标题/placeholder/提示词/工具白名单
- [x] `shared/pet/subtitle.ts` + exports
- [x] `core/chat/context/pet-chat.ts`：`toPetChatAssistant`
- [x] `pet-chat.test.ts`：工具/记忆/技能/知识库收敛
- [x] `turn-context-assembly.ts`：私聊分支（跳过 recall/workspace/operator，追加提示词）
- [x] `assembly/prompt.ts`：`petChat` 参数
- [x] `assembly/tools.ts`：`petChat` 关闭 flows
- [x] `pnpm --filter @wbfm/shared test`、`pnpm --filter @wbfm/core test`

## T3 私聊 UI 与入口

- [x] `use-pet-chat-room.ts`：幂等创建/复用私聊会话
- [x] `chat-page.tsx`：`?pet=1` 模式、侧栏过滤、隐藏阶段条/召回条
- [x] `chat-header.tsx`：私聊标题/副标题/回到工作台
- [x] `chat-composer-area.tsx`：placeholder 透传
- [x] `use-conversations.ts`：create kind / list kind
- [x] `pet-stage.tsx`：双击 `/chat?pet=1`
- [x] `pet-manager.ts`：右键「聊两句」focus `/chat?pet=1`
- [x] `pnpm --filter @wbfm/web test`

## T4 字幕统一

- [x] `pet-subtitle-priority.ts`（桌宠窗引用 shared）
- [x] `pet-stage.tsx`：表演台词 / 本地短句分桶，气泡优先级
- [x] `use-pet-directive.ts`：`showPerformanceLine`
- [x] `use-pet-voice-relay.ts`：丢弃舞台说明片段
- [x] `voice-chat-bridge.ts`：入队前过滤
- [x] `read-aloud-text.ts`：按行剔除 `【】`/选项/分隔线
- [x] 50 条字幕 fixtures + 过滤边界测试

## T5 门禁与真机

- [x] `pnpm typecheck`
- [x] `pnpm check:lines`
- [x] `pnpm check:structure`
- [x] 真机：双击进私聊、发消息、回工作台、侧栏无私聊
- [x] 真机：`say` 台词优先级、`【微笑】`/选项不进气泡
- [x] 截图与报告，询问提交
