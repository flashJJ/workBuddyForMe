/**
 * v7.10 Task 2：审批摘要脱敏与长度裁剪（展示与审计用，不改变绑定哈希）。
 * 只对展示文本脱敏；绑定 argsHash 仍由规范化实际参数计算。
 */

const SENSITIVE_KEY =
  '(?:password|passwd|pwd|secret|token|access[_]?token|refresh[_]?token|api[_]?key|authorization|cookie|set-cookie|credential|private[_]?key)';

const JSON_PAIR_RE = new RegExp(`("${SENSITIVE_KEY}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, 'gi');
const KV_PAIR_RE = new RegExp(`(\\b${SENSITIVE_KEY}\\b\\s*[:=]\\s*)([^\\s,;&}]+)`, 'gi');

export function redactSensitiveText(text: string): string {
  if (!text) return text;
  return text
    .replace(JSON_PAIR_RE, '$1"***"')
    .replace(KV_PAIR_RE, '$1***');
}

export function clipApprovalSummary(text: string, maxLength = 240): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}…` : compact;
}

export function redactApprovalSummary(text: string, maxLength = 240): string {
  return clipApprovalSummary(redactSensitiveText(text), maxLength);
}
