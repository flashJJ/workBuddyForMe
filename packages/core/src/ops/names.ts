/** v7.56/v7.57：WBFM Ops 稳定工具名（只读 3 个 + 写预览/执行 2 个） */
export const WBFM_OPS_TOOL_NAMES = [
  'wbfm_help',
  'wbfm_describe',
  'wbfm_explain',
  'wbfm_preview',
  'wbfm_execute',
] as const;
export type WbfmOpsToolName = (typeof WBFM_OPS_TOOL_NAMES)[number];
