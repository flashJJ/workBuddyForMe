/** v7.56：WBFM Ops 稳定工具名（只读首版；写工具 v7.57 追加） */
export const WBFM_OPS_TOOL_NAMES = ['wbfm_help', 'wbfm_describe', 'wbfm_explain'] as const;
export type WbfmOpsToolName = (typeof WBFM_OPS_TOOL_NAMES)[number];
