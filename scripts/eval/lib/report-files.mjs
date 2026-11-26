import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * v5.5：报告双写——PREFIX.json 供机器读取，PREFIX.md 供人工对照。
 * 传入路径若带 .json/.md 后缀会先去掉，避免产生 report.json.json。
 * @returns {Promise<{json:string, md:string}>}
 */
export async function writeReportPair(basePath, report, renderMarkdown) {
  const base = basePath.replace(/\.(json|md)$/i, '');
  await mkdir(dirname(base), { recursive: true });
  await writeFile(`${base}.json`, JSON.stringify(report, null, 2), 'utf-8');
  await writeFile(`${base}.md`, renderMarkdown(report), 'utf-8');
  return { json: `${base}.json`, md: `${base}.md` };
}
