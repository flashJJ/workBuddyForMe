/** 敏感值在 settings 轨中的占位 */
const REDACTED_PLACEHOLDER = '[REDACTED]';
/** 凭据类设置键：值为密文字符串（非 {encrypted,ciphertext} 结构），也须脱敏 */
const CREDENTIAL_SETTINGS_KEYS = new Set(['search-credentials', 'voice-cloud-credentials', 'ops-mcp']);

function redactCredentialEntry(key: string, value: unknown): unknown {
  if (typeof value === 'string') return REDACTED_PLACEHOLDER;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return deepSanitize(value);
  const out: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(value as Record<string, unknown>)) {
    const sensitive =
      key === 'ops-mcp'
        ? field === 'token'
        : key !== 'voice-cloud-credentials' || field === 'secretId' || field === 'secretKey';
    out[field] = sensitive && typeof fieldValue === 'string'
      ? REDACTED_PLACEHOLDER
      : deepSanitize(fieldValue);
  }
  return out;
}

/**
 * settings_kv 脱敏：任何形如 { encrypted: true, ciphertext: string } 的 JSON 值，
 * 用 '[REDACTED]' 替换 ciphertext；搜索/云端语音凭据键单独按键脱敏。递归处理嵌套结构。
 */
export function sanitizeSettings(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] = CREDENTIAL_SETTINGS_KEYS.has(key)
      ? redactCredentialEntry(key, value)
      : deepSanitize(value);
  }
  return out;
}

function deepSanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  if (obj.encrypted === true && typeof obj.ciphertext === 'string') {
    return { ...obj, ciphertext: REDACTED_PLACEHOLDER };
  }
  if (Array.isArray(value)) return value.map(deepSanitize);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = deepSanitize(v);
  return out;
}
