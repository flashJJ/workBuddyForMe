import { createHash } from 'node:crypto';

/** 隔离网页会话的脱敏 URL 摘要（只回传域名与哈希，不落完整 URL）。 */
export function urlInfo(url: string): { domain: string; urlHash: string } {
  try {
    const parsed = new URL(url);
    const urlHash = createHash('sha256').update(parsed.toString()).digest('hex');
    return { domain: parsed.hostname.toLowerCase(), urlHash };
  } catch {
    return { domain: '', urlHash: createHash('sha256').update(url).digest('hex') };
  }
}
