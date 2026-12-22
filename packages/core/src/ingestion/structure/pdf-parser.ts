import type { PdfPageItems } from '../parse/read-document';
import { assembleDocument } from './assembler';
import type { BlockSegment, ParsedDocument } from './types';
import { buildPdfLines, median } from './pdf/pdf-lines';
import { buildPageSegments } from './pdf/pdf-page-segments';

export { buildPdfLines } from './pdf/pdf-lines';

/** 文字层 PDF 结构解析：页 → 章节/段落/列表/表格/图注 */
export function buildPdfDocument(
  pages: readonly PdfPageItems[],
  initialWarnings: readonly string[] = [],
): ParsedDocument {
  const allLines = pages.flatMap((page) => buildPdfLines(page.items));
  const bodyFontSize = median(allLines.map((line) => line.fontSize)) || 12;
  const segments: BlockSegment[] = [];
  const warnings = [...initialWarnings];
  for (const page of pages) {
    const built = buildPageSegments(page, bodyFontSize);
    segments.push(...built.segments);
    warnings.push(...built.warnings);
  }
  return assembleDocument(segments, warnings);
}
