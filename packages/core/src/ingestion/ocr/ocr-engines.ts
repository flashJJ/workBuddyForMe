import {
  OCR_PAGE_TIMEOUT_MS,
  OCR_TESSERACT_MAX_PIXELS,
  OCR_TESSERACT_SCALE,
  OCR_VISION_MAX_PIXELS,
  OCR_VISION_SCALE,
} from '@wbfm/shared/constants';
import { renderPdfPagesToPng } from '../parse/pdf-render';
import { recognizePageWithVision } from './ocr-vision';
import { createTesseractSession } from './ocr-tesseract';
import { resolveVisionTarget } from '../vision-target';
import type { RunPdfOcrParams } from './ocr-contracts';

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** 限时执行：超时抛 OCR_PAGE_TIMEOUT；正常完成时清理定时器 */
function withPageTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('OCR_PAGE_TIMEOUT')), timeoutMs);
  });
  return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
}

/** 视觉引擎：整份 PDF 只打开一次批量渲染，再逐页识别，单页超时跳过该页 */
export async function runVisionPages(
  params: RunPdfOcrParams,
  targets: number[],
  rootSignal: AbortSignal,
  deadlineSignal: AbortSignal,
): Promise<{ ocrByPage: Map<number, string>; partial: boolean; fatal: Error | null }> {
  const target = resolveVisionTarget(params.deps)!;
  const ocrByPage = new Map<number, string>();
  let partial = false;

  // 一次打开 PDF 渲染全部目标页（pdfjs 会 detach 输入缓冲，不能逐页重复打开）
  let pngByPage: Map<number, Buffer>;
  try {
    const rendered = await renderPdfPagesToPng(
      params.data,
      targets,
      OCR_VISION_SCALE,
      OCR_VISION_MAX_PIXELS,
    );
    pngByPage = new Map(rendered.map((page) => [page.pageNumber, page.png]));
  } catch (error) {
    return {
      ocrByPage,
      partial,
      fatal: error instanceof Error ? error : new Error(String(error)),
    };
  }

  for (const pageNumber of targets) {
    if (rootSignal.aborted || deadlineSignal.aborted) return { ocrByPage, partial: true, fatal: null };
    const pageSignal = AbortSignal.any([
      rootSignal,
      deadlineSignal,
      AbortSignal.timeout(OCR_PAGE_TIMEOUT_MS),
    ]);
    try {
      const png = pngByPage.get(pageNumber);
      if (!png) throw new Error('页面渲染失败');
      const text = await recognizePageWithVision(target, png, pageSignal);
      if (text.trim()) ocrByPage.set(pageNumber, text);
      else partial = true; // 视觉模型空响应视为该页失败
    } catch (error) {
      if (isAbortError(error) && !rootSignal.aborted && !deadlineSignal.aborted) {
        partial = true; // 单页超时：跳过该页，继续下一页
        continue;
      }
      if (ocrByPage.size === 0) {
        return { ocrByPage, partial, fatal: error instanceof Error ? error : new Error(String(error)) };
      }
      partial = true; // 上游中断且已有部分结果：收尾为 partial
      break;
    } finally {
      params.onProgress?.(ocrByPage.size, targets.length);
    }
  }
  return { ocrByPage, partial, fatal: null };
}

/** tesseract 引擎：整份 PDF 批量渲染一次，单 worker 逐页识别；单页超时后 worker 不可复用，整体收尾 */
export async function runTesseractPages(
  params: RunPdfOcrParams,
  targets: number[],
  rootSignal: AbortSignal,
  deadlineSignal: AbortSignal,
): Promise<{ ocrByPage: Map<number, string>; partial: boolean }> {
  // 一次打开 PDF 渲染全部目标页（pdfjs 会 detach 输入缓冲，不能逐页重复打开）；
  // 超大画幅页按像素预算等比缩回，防单页位图把进程内存打爆
  const rendered = await renderPdfPagesToPng(
    params.data,
    targets,
    OCR_TESSERACT_SCALE,
    OCR_TESSERACT_MAX_PIXELS,
  );
  const pngByPage = new Map(rendered.map((page) => [page.pageNumber, page.png]));

  const session = await createTesseractSession();
  const ocrByPage = new Map<number, string>();
  let partial = false;
  try {
    for (const pageNumber of targets) {
      if (rootSignal.aborted || deadlineSignal.aborted) return { ocrByPage, partial: true };
      try {
        const png = pngByPage.get(pageNumber);
        if (!png) throw new Error('页面渲染失败');
        const text = await withPageTimeout(session.recognize(png), OCR_PAGE_TIMEOUT_MS);
        if (text.trim()) ocrByPage.set(pageNumber, text);
        else partial = true;
      } catch (error) {
        partial = true;
        if (
          isAbortError(error) ||
          (error instanceof Error && error.message === 'OCR_PAGE_TIMEOUT')
        ) {
          break; // worker 可能已脏，不再继续
        }
        if (ocrByPage.size === 0) throw error;
        break;
      } finally {
        params.onProgress?.(ocrByPage.size, targets.length);
      }
    }
  } finally {
    try {
      await session.terminate();
    } catch {
      // 终止失败不覆盖 OCR 主流程错误
    }
  }
  return { ocrByPage, partial };
}
