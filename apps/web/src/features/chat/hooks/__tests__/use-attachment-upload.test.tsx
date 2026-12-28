// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useAttachmentUpload } from '../use-attachment-upload';

const mocks = vi.hoisted(() => ({
  apiUpload: vi.fn<(path: string, form: FormData, init?: RequestInit) => Promise<{ id: string }>>(),
  compressImage: vi.fn<(file: File) => Promise<{ blob: Blob; filename: string }>>(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiUpload: mocks.apiUpload };
});

vi.mock('@/lib/utils/image', () => ({
  isSupportedImage: () => true,
  compressImage: mocks.compressImage,
}));

const createObjectURL = vi.fn(() => 'blob:preview');
const revokeObjectURL = vi.fn();
let sequence = 0;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

function restoreUrlMethod(name: 'createObjectURL' | 'revokeObjectURL', original: unknown) {
  if (typeof original === 'function') {
    Object.defineProperty(URL, name, { configurable: true, writable: true, value: original });
  } else {
    delete (URL as unknown as Record<string, unknown>)[name];
  }
}

const file = new File(['image'], 'a.png', { type: 'image/png' });

describe('v7.70 聊天图片上传预览 URL 生命周期', () => {
  beforeEach(() => {
    sequence = 0;
    createObjectURL.mockReset();
    createObjectURL.mockImplementation(() => `blob:preview-${++sequence}`);
    revokeObjectURL.mockReset();
    mocks.apiUpload.mockReset();
    mocks.compressImage.mockReset();
    mocks.compressImage.mockImplementation(async (input: File) => ({
      blob: input,
      filename: input.name,
    }));
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL });
  });

  afterEach(() => {
    restoreUrlMethod('createObjectURL', originalCreate);
    restoreUrlMethod('revokeObjectURL', originalRevoke);
  });

  it('上传中卸载会中止在途请求，迟到响应不再创建预览 URL', async () => {
    let resolveUpload!: (value: { id: string }) => void;
    const pending = new Promise<{ id: string }>((resolve) => {
      resolveUpload = resolve;
    });
    mocks.apiUpload.mockReturnValueOnce(pending);
    const onError = vi.fn();
    const { result, unmount } = renderHook(() => useAttachmentUpload({ onError }));
    let adding!: Promise<void>;
    act(() => {
      adding = result.current.addFiles([file]);
    });
    await waitFor(() => expect(mocks.apiUpload).toHaveBeenCalledTimes(1));
    const options = mocks.apiUpload.mock.calls[0]?.[2];
    expect(options?.signal).toBeDefined();
    expect(options?.signal?.aborted).toBe(false);

    unmount();
    expect(options?.signal?.aborted).toBe(true);
    await act(async () => {
      resolveUpload({ id: 'late-id' });
      await adding;
    });
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('压缩中卸载：不再继续上传，也不创建预览 URL', async () => {
    let resolveCompress!: (value: { blob: Blob; filename: string }) => void;
    mocks.compressImage.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCompress = resolve;
      }),
    );
    const onError = vi.fn();
    const { result, unmount } = renderHook(() => useAttachmentUpload({ onError }));
    let adding!: Promise<void>;
    act(() => {
      adding = result.current.addFiles([file]);
    });
    await waitFor(() => expect(mocks.compressImage).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      resolveCompress({ blob: file, filename: file.name });
      await adding;
    });
    expect(mocks.apiUpload).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('正常上传后卸载会回收已入列的预览 URL', async () => {
    mocks.apiUpload.mockResolvedValueOnce({ id: 'att-1' });
    const onError = vi.fn();
    const { result, unmount } = renderHook(() => useAttachmentUpload({ onError }));
    await act(async () => {
      await result.current.addFiles([file]);
    });
    expect(result.current.items).toHaveLength(1);
    const previewUrl = result.current.items[0]!.previewUrl;

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith(previewUrl);
  });
});
