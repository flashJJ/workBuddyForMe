import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCENARIO_PREFIX } from './registry.mjs';

export function collectScenarios(results) {
  return results.flatMap(({ target, assertions }) =>
    assertions
      .map((item) => {
        const name = item.title?.match(SCENARIO_PREFIX)?.[1];
        if (!name) return null;
        return {
          name,
          title: item.title,
          status: item.status,
          duration: Math.round(item.duration ?? 0),
          failureMessages: item.failureMessages ?? [],
          targetId: target.id,
          domain: target.domain,
          hint: target.hints?.[name] ?? null,
        };
      })
      .filter(Boolean),
  );
}

export function summarize(scenarios) {
  const passed = scenarios.filter((item) => item.status === 'passed').length;
  const failed = scenarios.filter((item) => item.status === 'failed').length;
  return { passed, failed, skipped: scenarios.length - passed - failed, total: scenarios.length };
}

export function printReport(scenarios, targetCount) {
  const summary = summarize(scenarios);
  console.log(`\n质量工程自测（${scenarios.length} 个核心场景，${targetCount} 个目标）`);
  for (const item of scenarios) {
    const status =
      item.status === 'passed' ? 'PASS' : item.status === 'failed' ? 'FAIL' : 'SKIP';
    console.log(`  ${status}  [${item.name}] ${item.duration}ms`);
    if (status === 'FAIL') {
      const detail = item.failureMessages.join('\n').split('\n').slice(0, 3).join('\n');
      if (detail) console.log(`        ${detail.replace(/\n/g, '\n        ')}`);
      if (item.hint) console.log(`        定位提示：${item.hint}`);
    }
  }
  console.log(`\n结论：${summary.passed}/${summary.total} 通过，${summary.failed} 个失败`);
  return summary;
}

export function writeJsonReport(file, payload) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}
