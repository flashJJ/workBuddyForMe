import path from 'node:path';

export function envText(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function isLoopbackHost(value: string): boolean {
  return value === '127.0.0.1';
}

export function parseE2eCoreUrl(raw: string): { ok: true; url: string } | { ok: false; nonLoopback: boolean } {
  if (!raw) return { ok: false, nonLoopback: false };
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return { ok: false, nonLoopback: false };
    if (!isLoopbackHost(parsed.hostname)) return { ok: false, nonLoopback: true };
    if (!parsed.port) return { ok: false, nonLoopback: false };
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return { ok: false, nonLoopback: false };
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      return { ok: false, nonLoopback: false };
    }
    return { ok: true, url: parsed.origin };
  } catch {
    return { ok: false, nonLoopback: false };
  }
}

export function normalizeForCompare(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** 数据根必须位于本次 tmpdir 之下且不等于 tmpdir 本身/主目录/产品数据根 */
export function isIsolatedTmpDir(
  raw: string,
  tmpDir: string,
  forbiddenRoots: readonly string[],
): boolean {
  if (!raw || !path.isAbsolute(raw)) return false;
  const resolved = path.resolve(raw);
  const rel = path.relative(path.resolve(tmpDir), resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const normalized = normalizeForCompare(resolved);
  return !forbiddenRoots.some((forbidden) => normalizeForCompare(forbidden) === normalized);
}

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function hasUsableToken(env: NodeJS.ProcessEnv, key: string): boolean {
  const raw = env[key];
  return typeof raw === 'string' && raw.length >= 16 && !/\s/.test(raw) && !hasControlChar(raw);
}
