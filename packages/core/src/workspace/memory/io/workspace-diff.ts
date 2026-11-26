import type { MemoryWorkspaceDiffLine } from '@wbfm/shared/types';

/**
 * v5.4 工作区逐行 diff 纯函数。
 * 只做单页两版本的 LCS；输出上限 400 行，输入超过 1000 行时按截断标记。
 */

const MAX_DIFF_LINES = 400;
const MAX_INPUT_LINES = 1_000;

export interface WorkspaceDiffResult {
  lines: MemoryWorkspaceDiffLine[];
  truncated: boolean;
}

export function diffWorkspaceContent(from: string, to: string): WorkspaceDiffResult {
  const fromAll = from.split('\n');
  const toAll = to.split('\n');
  let truncated = fromAll.length > MAX_INPUT_LINES || toAll.length > MAX_INPUT_LINES;
  const a = fromAll.slice(0, MAX_INPUT_LINES);
  const b = toAll.slice(0, MAX_INPUT_LINES);

  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        a[i] === b[j]
          ? (lcs[i + 1]![j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]![j] ?? 0, lcs[i]![j + 1] ?? 0);
    }
  }

  const lines: MemoryWorkspaceDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', text: a[i]! });
      i += 1;
      j += 1;
    } else if ((lcs[i + 1]![j] ?? 0) >= (lcs[i]![j + 1] ?? 0)) {
      lines.push({ type: 'del', text: a[i]! });
      i += 1;
    } else {
      lines.push({ type: 'add', text: b[j]! });
      j += 1;
    }
    if (lines.length >= MAX_DIFF_LINES) {
      truncated = true;
      break;
    }
  }
  while (lines.length < MAX_DIFF_LINES && i < a.length) {
    lines.push({ type: 'del', text: a[i]! });
    i += 1;
  }
  while (lines.length < MAX_DIFF_LINES && j < b.length) {
    lines.push({ type: 'add', text: b[j]! });
    j += 1;
  }
  if (i < a.length || j < b.length) truncated = true;
  return { lines, truncated };
}
