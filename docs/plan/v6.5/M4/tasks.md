# v6.5 M4 任务清单

> 规格：[spec.md](./spec.md)
> 状态：✅ 已完成（2026-12-03）

## 1. 按钮布局

- [x] 按钮区 `role=toolbar` + `aria-label=窗口工具`
- [x] 六个按钮统一 inset focus ring
- [x] 360×480 最小尺寸无横向溢出（总宽恰好 360）

## 2. 空状态

- [x] `MessageList` 增加 `petMode` 空态分支
- [x] 专属文案：这里只有你们两个人 / 说点悄悄话…
- [x] 生活向提示三条，点击只填草稿
- [x] 私聊空态不渲染工作台模板入口
- [x] 文案入 shared i18n（zh / en）

## 3. 键盘可达

- [x] Tab 顺序覆盖静音 → 置顶 → 重置 → 工作台 → 最小化 → 关闭
- [x] 焦点可见（inset ring，真机 computed style 校验）
- [x] Enter 激活静音并往返，状态与落盘一致

## 4. 性能

- [x] 私聊窗无 canvas（不抢桌宠渲染）
- [x] 主窗 heap 37MB（预算 ≤84.6MB）
- [x] 私聊窗 heap 44MB / 559 DOM 节点，无新增常驻 AudioContext
- [x] 无新增依赖与资产

## 5. 回归

- [x] v6.4 真机矩阵 22/22 PASS（`D:\caches\temp\wbfm-m5-matrix.json`）
- [x] M4 UI E2E 10/10 PASS（`wbfm-v65-m4-ui-report.json`）
- [x] 私聊空态页面级单测
- [x] `use-proactive-chat-quiet` 迁到共享 MSW handler（原 fetch stub 被 MSW 门禁拒绝）

## 6. 门禁

- [x] `pnpm check` 全绿（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计）
- [x] 行数：message-list 276 / chat-page 299 / 标题栏 148

## 7. 完成定义

- 最小窗口布局、键盘路径与空态符合私聊场景；
- 性能指标不高于 v6.4 基线；
- v6.4 真机矩阵无回归；工程门禁全绿。
