import type { OcrEngine } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../services/base/deps';

export interface OcrRunResult {
  /** 合并文字层页与 OCR 页后的全文 */
  text: string;
  /**
   * v1.3：逐页合并结果（文字层页与 OCR 页二选一，已过滤空白页），
   * 保留真实 PDF 页码供摄取侧构造页/段坐标；与 text 同源同序。
   */
  pages: Array<{ pageNo: number; text: string }>;
  engine: OcrEngine;
  /** true=存在被跳过页（单页超时/总超时/超 50 页），文本不完整 */
  partial: boolean;
  processedPages: number;
  totalPages: number;
}

export interface RunPdfOcrParams {
  deps: ServiceDeps;
  data: Uint8Array;
  /** readPdfPageTexts 产出的逐页文字层 */
  pageTexts: string[];
  signal?: AbortSignal;
  onProgress?: (processed: number, total: number) => void;
}
