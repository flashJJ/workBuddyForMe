# v6.5 M4 体验收口 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M4
> 本里程碑只做体验收口与回归：按钮布局、空状态、键盘可达、性能采样、v6.4 矩阵回归；
> 不新增能力，发现缺陷按最小修复处理并记录。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| A1 | 标题栏按钮布局：最小窗宽 360 下不溢出，工具区有 toolbar 语义 | 真机：6 个按钮完整可见、`scrollWidth ≤ clientWidth` |
| A2 | 私聊空态：专属文案与提示，不出现工作台模板入口 | 单测 + 组件渲染 |
| A3 | 键盘可达：Tab 覆盖全部窗口按钮、焦点可见、Enter 可激活 | 真机：焦点顺序与 inset ring；Enter 切换静音 |
| A4 | 性能：私聊窗不挂 canvas、JS heap 可读且不超阈值 | 真机采样；主窗 heap 与桌宠 canvas 回归 |
| A5 | v6.4 真机矩阵回归 | 22/22 PASS |
| A6 | 全量工程门禁 | `pnpm check` 全绿 |

**不做**：新功能、全局快捷键调整、打包态 Playwright 全量重建（留给 M5 发布验收）。

## 2. 实现

### 2.1 按钮布局与键盘

- 标题栏按钮区加 `role="toolbar" aria-label="窗口工具"`，拖拽区仍只覆盖标题空白；
- 六个按钮统一 inset ring（`focus-visible:ring-2 ring-inset`），贴边不被裁切；
- 360×480 最小尺寸实测：标题 42px、静音/置顶/重置各 40px、工作台 56px、最小化/关闭各 40px，总宽 360，无横向溢出；
- Tab 顺序：静音 → 置顶 → 重置 → 工作台 → 最小化 → 关闭；Enter 可直接激活（键盘）。

### 2.2 私聊空态

`MessageList` 增加 `petMode`：

- 空态图标改为 `Heart`，标题「这里只有你们两个人」、副文案「说点悄悄话，或者让她陪你待一会儿。」；
- 三条提示改为生活向：「今天过得怎么样？」「陪我待一会儿」「给我讲个笑话」；
- 不渲染「从模板开始」跳转（frameless 窗内不应把用户带离私聊）；
- 提示点击仍只填草稿不自动发送；
- 文案进 `chatMessages.list.pet*`（zh / en）。

### 2.3 性能

- 私聊窗不挂 WebGL canvas（桌宠窗 canvas 数保持 1）；
- 主窗 JS heap 37MB（预算 ≤84.6MB）；私聊窗 heap 44MB、DOM 节点 559，无新增常驻 AudioContext；
- 无新增依赖与打包资产。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `apps/web/src/features/chat/page/pet-chat/pet-chat-title-bar.tsx` | toolbar 语义、统一 focus ring |
| `apps/web/src/features/chat/message/message-list.tsx` | `petMode` 空态分支 |
| `apps/web/src/features/chat/page/chat-page.tsx` | 透传 `petMode` |
| `packages/shared/src/i18n/messages/chat-messages.ts` | 私聊空态中英文案 |
| `apps/web/src/features/chat/page/chat-page-pet-chat.test.tsx` | 空态断言（由 `.ts` 改 `.tsx`） |
| `apps/web/src/features/chat/hooks/__tests__/use-proactive-chat-quiet.test.tsx` | 改用共享 MSW handler（通过新增 fetch stub 门禁） |

## 4. 验证

```powershell
pnpm check
pnpm --filter @wbfm/web exec vitest run src/features/chat/page/chat-page-pet-chat.test.tsx
node D:\caches\temp\wbfm-m5-matrix.mjs
node D:\caches\temp\wbfm-v65-m4-ui.mjs
```

结果：

- 全量门禁 `pnpm check` 通过（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计）；
- v6.4 矩阵 22/22 PASS（`wbfm-m5-matrix.json`）；
- M4 UI E2E 10/10 PASS（`wbfm-v65-m4-ui-report.json`）：最小宽度布局、toolbar 语义、Tab 顺序、焦点样式、Enter 静音往返、全局 `ttsEnabled` 不变、canvas/heap、关闭落盘；
- 空态由页面级单测覆盖（既有私聊会话已有消息，无法在真机稳定复现空态）。
