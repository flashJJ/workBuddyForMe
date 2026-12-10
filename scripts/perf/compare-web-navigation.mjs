#!/usr/bin/env node
/** Compare privacy-safe web-navigation summaries without dropping failures. */
import { readFile } from 'node:fs/promises';

const METRICS = ['elapsedMs', 'fcpMs', 'lcpMs', 'longtaskCount', 'longtaskMaxMs', 'domNodes'];

async function load(path) {
  const report = JSON.parse(await readFile(path, 'utf8'));
  if (report.schemaVersion !== '7.2-web-navigation-v1') throw new Error(`schema 不匹配：${path}`);
  if (!report.productionFlagFromCli) throw new Error('只比较显式 --production 的报告');
  return report;
}

function phase(report, route, phaseName) {
  return report.summary.routes.find((item) => item.route === route)?.phases[phaseName];
}

function delta(before, after) {
  if (before == null || after == null) return null;
  if (before === 0) return after === 0 ? 0 : null;
  return Math.round(((after - before) / before) * 1000) / 10;
}

export async function compareReports(beforePath, afterPath) {
  const before = await load(beforePath);
  const after = await load(afterPath);
  if (before.runsRequested !== after.runsRequested) throw new Error('采样轮数不同，不能直接比较');
  const routes = [];
  for (const route of before.routesRequested) {
    for (const phaseName of ['cold', 'warm']) {
      const a = phase(before, route, phaseName);
      const b = phase(after, route, phaseName);
      if (!a || !b) continue;
      const metrics = {};
      for (const metric of METRICS) {
        const x = a.metrics[metric]?.median ?? null;
        const y = b.metrics[metric]?.median ?? null;
        metrics[metric] = {
          before: x,
          after: y,
          deltaPercent: delta(x, y),
          ...(x === 0 && y !== 0 ? { absoluteDelta: y, baselineZero: true } : {}),
        };
      }
      routes.push({
        route,
        phase: phaseName,
        valid: [a.validSamples, b.validSamples],
        failed: [a.failedSamples, b.failedSamples],
        metrics,
      });
    }
  }
  const interactions = {};
  for (const [name, a] of Object.entries(before.summary.interactions)) {
    const b = after.summary.interactions[name];
    if (!b) continue;
    const x = a.metrics.latencyMs?.median ?? null;
    const y = b.metrics.latencyMs?.median ?? null;
    interactions[name] = {
      measured: [a.measured, b.measured],
      failed: [a.failed, b.failed],
      latencyBefore: x,
      latencyAfter: y,
      deltaPercent: delta(x, y),
    };
  }
  return {
    schemaVersion: '7.2-web-navigation-comparison-v1',
    beforeBuild: before.buildId,
    afterBuild: after.buildId,
    sameMachine: JSON.stringify(before.machine) === JSON.stringify(after.machine),
    runs: before.runsRequested,
    routes,
    interactions,
    note: 'deltaPercent=(after-before)/before；负值为改善。仅比较中位数，p95/范围见原始报告。失败样本不剔除。',
  };
}

const invoked =
  process.argv[1] &&
  import.meta.url === new URL(`file:///${process.argv[1].replaceAll('\\', '/')}`).href;
if (invoked) {
  const [before, after, out] = process.argv.slice(2);
  if (!before || !after) {
    console.error(
      '用法：node scripts/perf/compare-web-navigation.mjs <before.json> <after.json> [out.json]',
    );
    process.exitCode = 2;
  } else {
    const result = await compareReports(before, after);
    const json = `${JSON.stringify(result, null, 2)}\n`;
    if (out) await (await import('node:fs/promises')).writeFile(out, json, 'utf8');
    console.log(json);
  }
}
