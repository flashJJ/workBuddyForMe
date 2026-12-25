/**
 * 字节数展示（v7.35）：收敛仓库内重复的 formatBytes 实现。
 *
 * 默认（maxUnit=GB）：<1KB 显示 B；KB/MB 保留 1 位小数；≥1GB 显示 GB 保留 2 位小数。
 * maxUnit='MB'：≥1MB 始终按 MB 展示（不继续进位到 GB）；
 * maxUnit='KB'：≥1KB 始终按 KB 展示（不继续进位到 MB）。
 */
export type FormatBytesMaxUnit = 'KB' | 'MB' | 'GB';

export interface FormatBytesOptions {
  /** 最大展示单位，缺省 GB */
  maxUnit?: FormatBytesMaxUnit;
}

export function formatBytes(bytes: number, options: FormatBytesOptions = {}): string {
  const maxUnit = options.maxUnit ?? 'GB';
  const kb = bytes / 1024;
  const mb = kb / 1024;
  if (bytes < 1024) return `${bytes} B`;
  if (maxUnit === 'KB') return `${kb.toFixed(1)} KB`;
  if (bytes < 1024 * 1024) return `${kb.toFixed(1)} KB`;
  if (maxUnit === 'MB' || bytes < 1024 * 1024 * 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
