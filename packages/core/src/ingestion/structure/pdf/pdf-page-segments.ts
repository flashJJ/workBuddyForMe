import type { PdfPageItems } from '../../parse/read-document';
import type { BlockSegment } from '../types';
import { buildPdfLines, FONT_TOLERANCE, type PdfLine } from './pdf-lines';

const TABLE_CAPTION = /^(?:表|Table)\s*\d+/i;
const FIGURE_CAPTION = /^(?:图|Figure|圖)\s*\d+/i;
const BULLET = /^(?:[•·▪]|[-*])\s+/;
const NUMBERED_ITEM = /^(?:\(?\d+[.)、]|[（(][一二三四五六七八九十0-9]+[）)])\s*/;

function numberedHeadingLevel(
  text: string,
  fontSize: number,
  bodyFontSize: number,
): number | null {
  if (text.length > 60 || /[。！？；]$/.test(text)) return null;
  if (/^第[一二三四五六七八九十百0-9]+[章节篇部分]/.test(text)) return 1;
  if (fontSize <= bodyFontSize * 1.15) return null;
  if (/^[一二三四五六七八九十]+、/.test(text)) return 2;
  if (/^\d+\.\d+/.test(text)) return 3;
  if (/^\d+[、.]/.test(text)) return 2;
  return null;
}

function isTableLine(line: PdfLine): boolean {
  return line.cells.length >= 2;
}

/** 单页结构：标题/列表/表格/段落/图注，表格按连续多列行启发式识别 */
export function buildPageSegments(page: PdfPageItems, bodyFontSize: number): {
  segments: BlockSegment[];
  warnings: string[];
} {
  const lines = buildPdfLines(page.items);
  const warnings: string[] = [];
  const segments: BlockSegment[] = [];
  const headingSizes = [...new Set(
    lines
      .filter((line) => line.cells.length === 1 && line.text.length <= 80 && line.fontSize > bodyFontSize * 1.15)
      .map((line) => line.fontSize),
  )].sort((a, b) => b - a);
  const headingLevel = (fontSize: number) => {
    const found = headingSizes.findIndex((size) => Math.abs(size - fontSize) < FONT_TOLERANCE);
    return found >= 0 ? Math.min(found + 1, 4) : 1;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.text.trim()) {
      index += 1;
      continue;
    }

    if (!isTableLine(line)) {
      const numbered = numberedHeadingLevel(line.text, line.fontSize, bodyFontSize);
      const sizeHeading = line.text.length <= 80 && line.fontSize > bodyFontSize * 1.15;
      if (numbered !== null || sizeHeading) {
        segments.push({
          kind: 'heading',
          content: line.text,
          pageNo: page.pageNo,
          headingLevel: numbered ?? headingLevel(line.fontSize),
        });
        index += 1;
        continue;
      }
    }

    if (isTableLine(line)) {
      const rows: string[][] = [];
      const start = index;
      while (index < lines.length && isTableLine(lines[index]!)) {
        rows.push(lines[index]!.cells);
        index += 1;
      }
      if (rows.length >= 2) {
        const columnCount = rows[0]!.length;
        const mismatch = rows.findIndex((row) => row.length !== columnCount);
        if (mismatch >= 0) {
          warnings.push(
            `PDF 第 ${page.pageNo} 页表格第 ${mismatch + 1} 行单元格数与表头不一致`,
          );
        }
        if (rows.length >= 4 && columnCount === 2) {
          warnings.push(`PDF 第 ${page.pageNo} 页疑似多栏排版，表格/章节识别可能不准确`);
        }
        const previous = segments[segments.length - 1];
        const caption =
          previous?.kind === 'paragraph' && TABLE_CAPTION.test(previous.content)
            ? previous.content
            : undefined;
        segments.push({
          kind: 'table',
          content: '',
          pageNo: page.pageNo,
          table: {
            header: rows[0]!,
            rows: rows.slice(1),
            caption,
            pageNo: page.pageNo,
          },
        });
        continue;
      }
      // 多列行不足两行时按普通段落回退，避免把单行公式/目录误判为表格
      index = start;
    }

    if (BULLET.test(line.text) || NUMBERED_ITEM.test(line.text)) {
      const items: string[] = [];
      while (
        index < lines.length &&
        (BULLET.test(lines[index]!.text) || NUMBERED_ITEM.test(lines[index]!.text))
      ) {
        items.push(lines[index]!.text.trim());
        index += 1;
      }
      segments.push({ kind: 'list', content: items.join('\n'), pageNo: page.pageNo });
      continue;
    }

    if (FIGURE_CAPTION.test(line.text)) {
      segments.push({ kind: 'figure', content: line.text.trim(), pageNo: page.pageNo });
      index += 1;
      continue;
    }

    const paragraph: string[] = [line.text.trim()];
    index += 1;
    while (index < lines.length) {
      const next = lines[index]!;
      if (
        isTableLine(next) ||
        BULLET.test(next.text) ||
        NUMBERED_ITEM.test(next.text) ||
        FIGURE_CAPTION.test(next.text) ||
        TABLE_CAPTION.test(next.text) ||
        numberedHeadingLevel(next.text, next.fontSize, bodyFontSize) !== null ||
        (next.text.length <= 80 && next.fontSize > bodyFontSize * 1.15)
      ) {
        break;
      }
      paragraph.push(next.text.trim());
      index += 1;
    }
    segments.push({ kind: 'paragraph', content: paragraph.join('\n'), pageNo: page.pageNo });
  }

  return { segments, warnings };
}
