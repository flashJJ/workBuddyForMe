interface PositionedItem {
  str: string;
  x: number;
  y: number;
  fontSize: number;
  width: number;
}

export interface PdfLine {
  text: string;
  cells: string[];
  fontSize: number;
  y: number;
}

const Y_TOLERANCE = 1.5;
export const FONT_TOLERANCE = 0.5;

function readItem(raw: unknown): PositionedItem | null {
  const item = raw as {
    str?: string;
    transform?: number[];
    width?: number;
  };
  if (!item.str) return null;
  const str = item.str.split('\x01').join('').trim();
  if (!str) return null;
  const transform = item.transform ?? [1, 0, 0, 1, 0, 0];
  return {
    str,
    x: transform[4] ?? 0,
    y: transform[5] ?? 0,
    fontSize: Math.abs(transform[3] ?? 1) || 1,
    width: typeof item.width === 'number' ? item.width : str.length * 0.6 * Math.abs(transform[3] ?? 1),
  };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
    : (sorted[mid] ?? 0);
}

/** 把同一行内按 x 间距拆成单元格；间距明显大于字高视为独立列 */
function splitCells(items: PositionedItem[], fontSize: number): string[] {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const cellGap = Math.max(12, fontSize * 1.5);
  const cells: string[] = [];
  let current = '';
  let lastEnd: number | null = null;

  for (const item of sorted) {
    if (lastEnd !== null && item.x - lastEnd > cellGap && current.trim()) {
      cells.push(current.trim());
      current = '';
    }
    current += item.str;
    lastEnd = item.x + item.width;
  }
  if (current.trim()) cells.push(current.trim());
  return cells;
}

/** 按 y/字号把 TextItem 合并成行；与 read-document 的旧合并规则一致，额外保留列切分 */
export function buildPdfLines(rawItems: readonly unknown[]): PdfLine[] {
  const items = rawItems
    .map(readItem)
    .filter((item): item is PositionedItem => item !== null);
  const lines: PdfLine[] = [];
  let current: PositionedItem[] = [];
  let prevY: number | null = null;
  let prevFontSize: number | null = null;

  const flush = () => {
    if (current.length === 0) return;
    const fontSize = Math.max(...current.map((item) => item.fontSize));
    const cells = splitCells(current, fontSize);
    const text = cells.join(' ');
    if (text.trim()) lines.push({ text: text.trim(), cells, fontSize, y: prevY ?? 0 });
    current = [];
  };

  for (const item of items) {
    const rowChanged = prevY !== null && Math.abs(item.y - prevY) > Y_TOLERANCE;
    const fontChanged =
      prevFontSize !== null &&
      Math.abs(item.fontSize - prevFontSize) > FONT_TOLERANCE &&
      current.length > 0;
    if (rowChanged || fontChanged) flush();
    current.push(item);
    prevY = item.y;
    prevFontSize = item.fontSize;
  }
  flush();
  return lines;
}
