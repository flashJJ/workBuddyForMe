/**
 * @wbfm/shared 根 barrel（v1.1 M2 域子路径化）：
 * 只做各域 barrel / 叶契约的聚合，公开面与历史完全一致；新代码优先按域子路径导入：
 *   @wbfm/shared/schemas、@wbfm/shared/types、@wbfm/shared/errors、
 *   @wbfm/shared/api、@wbfm/shared/constants、@wbfm/shared/pet …
 * 根 barrel 在 v1.1 兼容期保留；各域导出名互斥，冲突在域 barrel 内解决。
 */
export * from './constants/index';
export * from './errors/index';
export * from './api/index';
export * from './types/index';
export * from './schemas/index';
// v7.14 能力清单单一真源（傻瓜包/就绪中心/修复动作）
export * from './capabilities/index';
// v4.1 Utility 打分与排序契约（web 与离线评测共用）
export * from './script/index';
export * from './backup';
export * from './updater';
export * from './pet';
export * from './pet/life';
export * from './notify';
// v2.7 工作信号与审批信封（task/flow/agent → 桌宠聚合）
export * from './work-signal';
// v2.11 桌面目录选择桥（外部代理 cwd）
export * from './dialog';
// v4.4 M2 桌面背景文件桥（选择/列表/删除）
export * from './bridges/background';
// v7.35 通用纯工具（formatBytes / clamp / clamp01 / sleep 唯一实现）
export * from './utils/index';
// v2.0 M3 系统事件感知桥（powerMonitor ↔ renderer）
export * from './awareness';
// v7.67 M2 桌面观察运行时桥（主进程调度 ↔ renderer 武装）
export * from './bridges/observation';
export * from './command';
export * from './version';
// v7.70 ARC-06：i18n 仅经 @wbfm/shared/i18n 子路径（及 i18n/runtime、i18n/zh-CN、i18n/en-US）
// 提供；根 barrel 不再聚合，避免客户端导入 clamp/formatBytes 等工具时把双语词典带入首屏。
export * from './events/index';
// v1.8 角色卡（Markdown 文本 mod：schema + 零依赖解析器）
export * from './character-card/index';
// v7.52 有效语境与能力作用域唯一纯解析入口
export * from './chat-context/index';
// v7.53 能力作用域与有效能力视图唯一纯解析入口
export * from './capability-scope/index';
// v7.54 会话类型 × 语境/能力契约矩阵唯一权威定义
export * from './context-matrix/index';
// v7.56 WBFM Ops 命令注册表与信封契约（纯元数据/校验）
export * from './ops/index';
