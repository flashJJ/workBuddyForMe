import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { writeReportPair } from './report-files.mjs';

describe('report-files 双写', () => {
  it('写入 PREFIX.json 与 PREFIX.md，并去掉已有后缀', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wbfm-report-'));
    const base = join(dir, 'nested', 'eval-report.json');
    const paths = await writeReportPair(base, { suite: 'memory-task', passed: true }, (report) =>
      `# ${report.suite}\n${report.passed}`,
    );
    assert.equal(paths.json, join(dir, 'nested', 'eval-report.json'));
    assert.equal(paths.md, join(dir, 'nested', 'eval-report.md'));
    assert.deepEqual(JSON.parse(await readFile(paths.json, 'utf-8')), {
      suite: 'memory-task',
      passed: true,
    });
    assert.equal(await readFile(paths.md, 'utf-8'), '# memory-task\ntrue');
  });
});
