# v6.3 M4 层次与叙事 Spec

> 对应 `docs/plan/v6.3/README.md` §3 P0-4、§4、§6 M4
> 前置：M3a/M3b 已落地（12 工具、导演台、小节目、候选自愈）
> 本里程碑拆为 **M4a 会话分层与私聊**、**M4b 字幕统一**、**M4c 验收回归**

## 1. 目标

1. **会话分层**：`Conversation.kind = 'work' | 'pet'`；工作台只列工作会话，私聊独立成一条「和她说」。
2. **私聊入口**：双击桌宠 / 右键「聊两句」直接进入私聊；不再只预填工作台草稿。
3. **私聊语气与能力**：私聊使用独立系统提示词，只保留桌宠表演工具，不查知识库、不跑流程、不召回工作记忆；保留情绪/关系/自我块。
4. **字幕一致**：桌宠气泡优先级 = 表演台词 > 语音字幕 > 本地短句；舞台说明/选项/分隔线不朗读、不进气泡。
5. **验收**：50 条字幕抽样、私聊 E2E、回归门禁；打扰率/性能口径不劣化。

## 2. 关键决策

| 决策点 | 结论 |
|---|---|
| 私聊载体 | **复用主窗** `/chat?pet=1` 的紧凑模式，不新开 BrowserWindow。原因：主窗是唯一 SSE 订阅者与唯一音频出口；新窗会重复 TTS/麦克风与桌宠中继。README 的「小窗」以紧凑布局交付，独立窗口留待后续 |
| 会话标识 | `conversations.kind TEXT NOT NULL DEFAULT 'work'`（迁移 v067）；`Conversation.kind?` 可选类型，读取时缺省回落 `work`，避免旧夹具全量改类型 |
| 私聊唯一性 | `POST /api/conversations {kind:'pet'}` 幂等：同助手已有私聊则直接返回，不重复创建 |
| 私聊标题 | 固定 `和她说`；`appendMessage` 自动改标题只对默认标题生效，私聊不会被首条消息改名 |
| 工作台列表 | 侧栏数据源过滤 `kind !== 'pet'`；`currentConversation` 仍按全量查找，保证私聊模式可加载消息 |
| 私聊提示词 | `PET_CHAT_SYSTEM_PROMPT`（shared 常量）；与全局追加提示词拼接后注入，不改 `buildTurnMessages` 签名 |
| 私聊工具面 | 克隆助手：`enabledTools = PET_PERFORM_TOOL_NAMES`（6 个）、`knowledgeBaseIds=[]`、`skillNames=['__pet_chat__']`、`retrieveAlways=false`、`memoryEnabled=false`、`stagePlan=null`；`includeFlows=false`。运行时已自动注入 pet 工具，白名单只需列出它们 |
| 私聊记忆 | 跳过 `safeRecallEvent`、工作区召回与工作区工具；跳过 `operatorBlock`/`operatorSearchBlock`（工作近况），保留 `selfBlock`、情绪、关系、事实块。回合后记忆提取沿用助手 `memoryEnabled=false` 自然关闭（不新增开关） |
| 入口 | 桌宠头部双击 `focusMain('/chat?pet=1')`；右键「聊两句」同一路径并保留 promptKey 预填 |
| 退出私聊 | 顶栏「回到工作台」→ `window.location.assign('/chat')`（整页切换，避免半状态残留） |
| 私聊 UI | 隐藏会话侧栏、阶段条、召回记忆条；顶栏显示「和她说 / 私聊」+ 回到工作台；输入框 placeholder「和她说点悄悄话…」 |
| 字幕优先级 | 新纯函数 `resolvePetSubtitle({quiet, performance, speaking, voiceSubtitle, localLine})`：quiet→空；performance→表演台词；speaking 且有语音字幕→语音；localLine→本地；否则语音 |
| 表演台词来源 | `usePetDirective` 的 `showLine` 改为专用 `showPerformanceLine`，与互动本地短句分桶；`say` 指令直接驱动气泡 |
| 舞台说明过滤 | shared `isStageDirectionFragment()`：整段 `【…】`、`A.`/`A、` 选项、纯 `——/--` 分隔线；在 `withVoice` 入队前丢弃（不合成、不上屏）；`stripForTts` 同步按行剔除 |
| 不修改 M0 契约 | `PetPerformanceCommand`/回执不变；M4 只加会话与字幕包装 |
| 验收口径 | 50 条字幕 fixtures 走纯函数单测；私聊 E2E 用真机脚本；打扰率沿用 quiet/dnd/sleep 门控，不做新统计面板 |

## 3. 数据与契约

### 3.1 会话

```ts
// shared/types/domain.ts
export interface Conversation extends Timestamped {
  // ...
  /** v6.3 M4：工作台/私聊两态；旧数据缺省 work */
  kind?: 'work' | 'pet';
}
```

迁移 v067：

```sql
ALTER TABLE conversations ADD COLUMN kind TEXT NOT NULL DEFAULT 'work';
CREATE INDEX IF NOT EXISTS idx_conversations_kind
  ON conversations(kind, last_message_at DESC);
```

创建入参：

```ts
conversationCreateSchema = z.object({
  assistantId: z.string().trim().min(1),
  title: z.string().trim().max(120).optional(),
  kind: z.enum(['work', 'pet']).optional(),
});
```

### 3.2 私聊提示词与工具

```ts
// shared/schemas/pet/chat.ts
export const PET_CHAT_TITLE = '和她说';
export const PET_CHAT_PLACEHOLDER = '和她说点悄悄话…';
export const PET_CHAT_ALLOWED_TOOLS = PET_PERFORM_TOOL_NAMES; // 6 个
export const PET_CHAT_SYSTEM_PROMPT = `...`;
```

### 3.3 字幕

```ts
// shared/pet/subtitle.ts
export function isStageDirectionFragment(text: string): boolean;
export function resolvePetSubtitle(input: {
  quiet: boolean;
  performance: string;
  speaking: boolean;
  voiceSubtitle: string;
  localLine: string;
}): string;
```

## 4. 执行链路

### 4.1 进入私聊

```text
双击桌宠 / 右键「聊两句」
  → focusMain('/chat?pet=1')
  → ChatPage 读取 pet=1
  → POST /api/conversations {assistantId, kind:'pet'}（幂等）
  → setConversationId(pet.id)
  → 私聊紧凑布局 + 独立提示词/工具面
```

### 4.2 私聊回合

```text
prepareTurnContext
  → loaded.conversation.kind === 'pet'
  → chatAssistant = toPetChatAssistant(assistant)
  → 跳过 memory recall / workspace recall / operator 块
  → assemblePromptBlocks(petChat) + system 追加 PET_CHAT_SYSTEM_PROMPT
  → assembleTurnMessages(petChat)：includeFlows=false
  → buildTools(chatAssistant) 只回 6 个 pet 工具
```

### 4.3 字幕

```text
say 指令 → showPerformanceLine → PetStage performanceLine
withVoice → 过滤舞台说明片段 → voice_audio.fragment → 主窗 relay subtitle
PetSubtitleBubble → resolvePetSubtitle(...)
```

## 5. 文件与改动

### 新增

| 文件 | 内容 |
|---|---|
| `packages/database/src/migrations/v067-conversation-kind.ts` | kind 列 + 索引 |
| `packages/database/src/migrations/v067-conversation-kind.test.ts` | 新库/旧库升级/默认 work |
| `packages/shared/src/schemas/pet/chat.ts` | 私聊标题/提示词/工具白名单/placeholder |
| `packages/shared/src/pet/subtitle.ts` | 舞台说明过滤 + 字幕优先级纯函数 |
| `packages/shared/src/pet/subtitle.test.ts` | 50 条字幕 fixtures + 过滤边界 |
| `packages/core/src/chat/context/pet-chat.ts` | `toPetChatAssistant()`（纯函数） |
| `packages/core/src/chat/context/pet-chat.test.ts` | 工具/记忆/技能/知识库收敛 |
| `apps/web/src/features/chat/page/use-pet-chat-room.ts` | 私聊会话幂等创建 |
| `apps/web/src/features/pet/stage/pet-subtitle-priority.ts` | 从 shared 重导出（供桌宠窗引用） |
| `apps/web/src/features/pet/stage/pet-subtitle-priority.test.ts` | 桌宠窗侧断言 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/types/domain.ts` | `Conversation.kind?` |
| `packages/shared/src/schemas/chat/conversation.ts` | create 增 `kind` |
| `packages/shared/src/schemas/pet/index.ts` / `packages/shared/src/pet.ts` | 导出 chat/subtitle |
| `packages/database/src/migrations/runner.ts` | 注册 v067 |
| `packages/database/src/repositories/mapper/conversation.ts` | `ConversationRow.kind?` + 映射 |
| `packages/database/src/repositories/chat/conversation-repo.ts` | create kind / findPet / list(kind) |
| `packages/core/src/services/assistant/conversation-service.ts` | create(kind) 幂等 + get 带 kind |
| `apps/web/src/app/api/conversations/route.ts` | list kind 过滤 + create kind |
| `packages/core/src/chat/context/turn-context-assembly.ts` | 私聊分支 |
| `packages/core/src/chat/context/assembly/prompt.ts` | `petChat` 参数，跳过技能/计划/operator |
| `packages/core/src/chat/context/assembly/tools.ts` | `petChat` 参数，关闭 flows |
| `apps/web/src/features/chat/page/chat-page.tsx` | pet 模式、侧栏过滤、私聊会话 |
| `apps/web/src/features/chat/page/chat-header.tsx` | 私聊标题 + 回到工作台 |
| `apps/web/src/features/chat/page/setup/chat-composer-area.tsx` | placeholder 透传 |
| `apps/web/src/lib/hooks/chat/use-conversations.ts` | create 支持 kind / list kind |
| `apps/web/src/features/pet/pet-stage.tsx` | 双击路径、表演台词分桶 |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.ts` | 使用 `showPerformanceLine` |
| `apps/web/src/features/pet/use-pet-voice-relay.ts` | 过滤舞台说明片段 |
| `apps/web/src/lib/server/voice/voice-chat-bridge.ts` | 入队前过滤舞台说明 |
| `apps/web/src/features/chat/composer/read-aloud-text.ts` | 按行剔除舞台说明/选项/分隔线 |
| `apps/web/src/features/chat/composer/read-aloud-text.test.ts` | 新增过滤用例 |
| `apps/desktop/src/main/pet/pet-manager.ts` | 「聊两句」focus `/chat?pet=1` |

### 迁移测试版本号

v067 后 `LATEST_SCHEMA_VERSION=67`；批量更新现有迁移测试中的 `toBe(66)` 与 `applied` 数组末尾 66。

## 6. UI 细节

- 私聊顶栏：左侧「和她说」+ 小字「私聊 · 只有你们」，右侧「回到工作台」；不显示助手切换器与分享/搜索。
- 私聊不显示会话侧栏、全局左侧导航、阶段条、召回记忆条；保留消息区、输入区、语音控件、形象栏。
- 输入区 placeholder：`和她说点悄悄话…`；任务模式按钮隐藏。
- 消息区与工作台一致（同一套消息渲染/重试/反馈）。
- 退出私聊整页跳回 `/chat`，保留工作台当前会话选择由现有状态恢复。

## 7. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/database test
pnpm --filter @wbfm/core test
pnpm --filter @wbfm/desktop test:unit
pnpm --filter @wbfm/web test
pnpm typecheck
pnpm check:lines
pnpm check:structure
```

真机：

1. 双击桌宠 → 主窗 `/chat?pet=1`，顶栏「和她说」，侧栏消失。
2. 私聊发一句 → 模型回复，气泡/语音正常；消息落库到 `kind='pet'` 会话。
3. 「回到工作台」→ `/chat`，工作台侧栏不出现私聊会话。
4. 私聊工具面：`/api/tools/debug` 仍可见 6 个工具；私聊回合不召回工作记忆（审计/日志无 recall 事件）。
5. 字幕：`say` 指令台词优先于 TTS 字幕；含 `【微笑】`/`A.` 选项的消息不进气泡、不进 TTS。
6. 截图：私聊空态、私聊一轮对话、工作台侧栏（无私聊）。

## 8. 不做

- 独立私聊 BrowserWindow（受单音频出口约束，留待后续版本）。
- 私聊独立记忆库（本版只做隔离，不做双记忆合并）。
- 录音/录屏导出与打扰率统计面板。
- 第三方角色/多席私聊。
