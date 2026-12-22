import {
  OCR_MAX_PAGES,
  OCR_TOTAL_TIMEOUT_MS,
  type OcrEngine,
} from '@wbfm/shared/constants';
import { pageNeedsOcr } from '../parse/read-document';
import {
  OcrEngineUnavailableError,
  OcrFailedError,
  OCR_GUIDANCE_MESSAGE,
} from './ocr-errors';
import { resolveVisionTarget } from '../vision-target';
import { runTesseractPages, runVisionPages } from './ocr-engines';
import type { OcrRunResult, RunPdfOcrParams } from './ocr-contracts';

export type { OcrRunResult, RunPdfOcrParams } from './ocr-contracts';

/** 逐页合并：OCR 页优先于文字层页，过滤空白页，保留真实页码（v1.3） */
function assemblePages(
  pageTexts: string[],
  ocrByPage: Map<number, string>,
): Array<{ pageNo: number; text: string }> {
  return pageTexts
    .map((layer, index) => {
      const pageNo = index + 1;
      const ocr = ocrByPage.get(pageNo);
      return { pageNo, text: ocr && ocr.trim() ? ocr.trim() : layer.trim() };
    })
    .filter((p) => p.text.length > 0);
}

/**
 * 图片型 PDF OCR 主编排：
 * 视觉模型优先；视觉引擎无任何产出即失败时降级 tesseract；
 * 两者都不可用/无文本时抛错（调用方标记 failed + 可读指引）。
 */
export async function runPdfOcr(params: RunPdfOcrParams): Promise<OcrRunResult> {
  const sparsePages = params.pageTexts
    .map((text, index) => ({ pageNumber: index + 1, text }))
    .filter((p) => pageNeedsOcr(p.text))
    .map((p) => p.pageNumber);

  const totalPages = params.pageTexts.length;
  if (sparsePages.length === 0) {
    const pages = assemblePages(params.pageTexts, new Map());
    return {
      text: pages.map((p) => p.text).join('\n\n'),
      pages,
      engine: 'vision',
      partial: false,
      processedPages: 0,
      totalPages,
    };
  }

  let capped = false;
  let targets = sparsePages;
  if (targets.length > OCR_MAX_PAGES) {
    targets = targets.slice(0, OCR_MAX_PAGES);
    capped = true;
  }

  const ownedController = params.signal ? null : new AbortController();
  const rootSignal = params.signal ?? ownedController!.signal;
  const deadlineController = new AbortController();
  const timer = setTimeout(
    () => deadlineController.abort(new Error('OCR_TOTAL_TIMEOUT')),
    OCR_TOTAL_TIMEOUT_MS,
  );
  // 外部取消联动总 deadline
  const onExternalAbort = () => deadlineController.abort(new Error('OCR_ABORTED'));
  if (params.signal) params.signal.addEventListener('abort', onExternalAbort, { once: true });

  let engine: OcrEngine = resolveVisionTarget(params.deps) ? 'vision' : 'tesseract';
  let ocrByPage = new Map<number, string>();
  let partial = false;

  try {
    if (engine === 'vision') {
      const vision = await runVisionPages(params, targets, rootSignal, deadlineController.signal);
      ocrByPage = vision.ocrByPage;
      partial = vision.partial;
      // 视觉引擎零产出致命失败 → 降级 tesseract
      if (vision.fatal && ocrByPage.size === 0) engine = 'tesseract';
    }
    if (engine === 'tesseract') {
      const tesseract = await runTesseractPages(
        params,
        targets,
        rootSignal,
        deadlineController.signal,
      );
      ocrByPage = tesseract.ocrByPage;
      partial = partial || tesseract.partial;
    }
  } catch (error) {
    if (error instanceof OcrEngineUnavailableError) throw error;
    throw new OcrFailedError(
      `扫描件识别失败：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }

  const pages = assemblePages(params.pageTexts, ocrByPage);
  const text = pages.map((p) => p.text).join('\n\n');
  if (!text.trim()) throw new OcrFailedError(OCR_GUIDANCE_MESSAGE);

  const timedOut = deadlineController.signal.aborted;
  return {
    text,
    pages,
    engine,
    partial: partial || capped || timedOut || ocrByPage.size < targets.length,
    processedPages: ocrByPage.size,
    totalPages,
  };
}
