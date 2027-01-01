#!/usr/bin/env node
/**
 * v7.70 ENG-03：生产依赖审计门禁。
 * - critical/high 必须为 0，或在 ALLOWLIST 中有到期日、负责人和理由的逐项豁免；
 * - 豁免到期即失败；moderate 只报告，不阻断（由定期评审决定是否升级）。
 * 用法：pnpm audit:prod
 */
import { execFileSync } from 'node:child_process';

/**
 * 逐项豁免（必须有到期日）。到期后门禁会重新失败，防止“永久忽略”。
 * 注意：这是风险接受记录，不代表漏洞已修复。
 */
const ALLOWLIST = {
  // zod 3 → 4 是主版本迁移（z.record/superRefine 等 30+ 处），需单独排期；当前先接受。
  '1243066': {
    module: 'zod',
    severity: 'high',
    owner: 'core/security',
    reason: 'zod 3.25.76 为全部 workspace 共享；升级到 zod 4 需单独迁移与回归，暂时按风险接受并限制请求体上限',
    expires: '2027-06-30',
  },
  // file-type 16 由 @nut-tree-fork/nut-js→jimp 0.22 固定；file-type 21 为 ESM 且 API 改变，直接 override 会破坏图像 MIME 识别。
  '1114301': {
    module: 'file-type',
    severity: 'moderate',
    owner: 'desktop/security',
    reason: '仅影响畸形 ASF 图片解析；入口为本地截图/图像处理，等待 nut-js/jimp 上游升级',
    expires: '2027-06-30',
  },
};

function auditJson() {
  const args = ['audit', '--prod', '--json'];
  try {
    return execFileSync('pnpm', args, {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    // pnpm audit 发现漏洞时退出码非 0，但 stdout 仍是完整 JSON
    const stdout = typeof error?.stdout === 'string' ? error.stdout : '';
    if (stdout.trim().startsWith('{')) return stdout;
    throw error;
  }
}

function main() {
  let report;
  try {
    report = JSON.parse(auditJson());
  } catch (error) {
    console.error('[audit] 无法解析 pnpm audit 输出：', error?.message ?? error);
    process.exit(2);
  }
  const advisories = Object.entries(report.advisories ?? {});
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, info: 0 };
  const failures = [];
  const today = new Date();

  for (const [id, advisory] of advisories) {
    const severity = advisory.severity ?? 'info';
    counts[severity] = (counts[severity] ?? 0) + 1;
    if (severity !== 'critical' && severity !== 'high') {
      console.log(`[audit] ${severity} ${advisory.module_name} (${id})：${advisory.title}`);
      continue;
    }
    const exemption = ALLOWLIST[id];
    const expired = exemption ? new Date(`${exemption.expires}T23:59:59Z`) < today : true;
    if (!exemption || expired) {
      failures.push({ id, advisory, reason: exemption ? `豁免已于 ${exemption.expires} 到期` : '未登记豁免' });
      continue;
    }
    console.log(
      `[audit] ${severity} ${advisory.module_name} (${id}) 已豁免至 ${exemption.expires}：${exemption.reason}`,
    );
  }

  console.log(
    `[audit] 合计 ${advisories.length} 条：critical ${counts.critical ?? 0} / high ${counts.high ?? 0} / ` +
      `moderate ${counts.moderate ?? 0} / low ${counts.low ?? 0} / info ${counts.info ?? 0}`,
  );
  if (failures.length > 0) {
    for (const { id, advisory, reason } of failures) {
      console.error(`[audit] 失败：${advisory.severity} ${advisory.module_name} (${id}) ${reason} — ${advisory.title}`);
    }
    process.exit(1);
  }
  console.log('[audit] 通过：critical/high 无未豁免项。');
}

main();
