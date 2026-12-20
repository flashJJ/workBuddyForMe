import { createHash } from 'node:crypto';
import path from 'node:path';

/** v7.9 Task 3：外部只读结果的路径规范化、allowedRoots 与敏感路径排除（纯函数）。 */

const SENSITIVE_SEGMENTS = new Set([
  '.ssh', '.aws', '.gnupg', '.git', '.env', 'cookies', 'login data', 'local state',
]);
const SENSITIVE_BASENAMES = new Set([
  '.env', '.env.local', '.env.production', '.env.development', 'id_rsa', 'id_ed25519',
  'credentials', 'credentials.json', 'cookies.sqlite', 'logins.json', 'key3.db', 'key4.db',
  'shadow', 'sam', 'system',
]);
const SENSITIVE_EXTENSIONS = new Set([
  '.pem', '.key', '.p12', '.pfx', '.kdbx', '.keystore', '.jks', '.der', '.crt',
]);
const SENSITIVE_BASENAME_PATTERN = /(^|[._-])(token|secret|password|passwd|credential|privatekey|cookie)([._-]|$)/i;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function normalizeExternalPath(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024 || hasControlChars(trimmed)) return null;
  try {
    return path.resolve(trimmed);
  } catch {
    return null;
  }
}

/** 与 Tools3000 同口径：大小写折叠 + 统一分隔符 + 去尾分隔符。 */
export function foldExternalPath(value: string): string {
  return value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export function isPathWithinAllowedRoots(filePath: string, roots: readonly string[]): boolean {
  const target = foldExternalPath(filePath);
  for (const root of roots) {
    const foldedRoot = foldExternalPath(root);
    if (!foldedRoot) continue;
    if (target === foldedRoot || target.startsWith(`${foldedRoot}\\`)) return true;
  }
  return false;
}

export function isSensitiveExternalPath(filePath: string): boolean {
  const parts = filePath.split(/[\\/]+/).filter(Boolean).map((part) => part.toLowerCase());
  if (parts.some((part) => SENSITIVE_SEGMENTS.has(part))) return true;
  const base = parts[parts.length - 1] ?? '';
  if (SENSITIVE_BASENAMES.has(base) || SENSITIVE_BASENAME_PATTERN.test(base)) return true;
  if (base.startsWith('.env.')) return true;
  const ext = path.extname(base).toLowerCase();
  return ext.length > 0 && SENSITIVE_EXTENSIONS.has(ext);
}

export function externalRefDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

/** 仅用于展示/匹配的相对路径：不暴露绝对根前缀。 */
export function relativeDisplayPath(filePath: string, roots: readonly string[]): string {
  const foldedTarget = foldExternalPath(filePath);
  for (const root of roots) {
    const foldedRoot = foldExternalPath(root);
    if (foldedTarget === foldedRoot) return '.';
    if (foldedTarget.startsWith(`${foldedRoot}\\`)) {
      return filePath.slice(foldedRoot.length + 1).replace(/\\/g, '/').slice(0, 200);
    }
  }
  return path.basename(filePath).slice(0, 120);
}

export function tailLabel(value: string, max = 120): string {
  let unpacked = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    unpacked += (code < 0x20 || code === 0x7f) ? ' ' : value[i]!;
  }
  const cleaned = unpacked.replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}
