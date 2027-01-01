'use client';

import * as React from 'react';
import type { Attachment } from '@wbfm/shared/types';
import { MAX_CHAT_ATTACHMENTS } from '@wbfm/shared/constants';
import { API } from '@/lib/api/endpoints';
import { apiUpload } from '@/lib/api/client';
import { compressImage, isSupportedImage } from '@/lib/utils/image';

export interface PendingAttachment {
  attachmentId: string;
  previewUrl: string;
}

interface UseAttachmentUploadOptions {
  onError: (message: string) => void;
}

/**
 * 聊天图片待发队列：压缩 → POST /api/attachments → 持 ID 入队。
 * 发送成功后由 reset 清空；对象 URL 在移除/卸载时回收，避免内存泄漏。
 */
export function useAttachmentUpload({ onError }: UseAttachmentUploadOptions) {
  const [items, setItems] = React.useState<PendingAttachment[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const itemsRef = React.useRef<PendingAttachment[]>([]);
  itemsRef.current = items;
  const aliveRef = React.useRef(true);
  const controllersRef = React.useRef<Set<AbortController>>(new Set());
  const urlsRef = React.useRef<Set<string>>(new Set());

  const releaseUrl = React.useCallback((url: string) => {
    if (!urlsRef.current.delete(url)) return;
    URL.revokeObjectURL(url);
  }, []);

  const revoke = React.useCallback((item: PendingAttachment) => {
    releaseUrl(item.previewUrl);
  }, [releaseUrl]);

  const remove = React.useCallback(
    (attachmentId: string) => {
      setItems((prev) => {
        const target = prev.find((item) => item.attachmentId === attachmentId);
        if (target) revoke(target);
        return prev.filter((item) => item.attachmentId !== attachmentId);
      });
    },
    [revoke],
  );

  const reset = React.useCallback(() => {
    itemsRef.current.forEach(revoke);
    setItems([]);
  }, [revoke]);

  const addFiles = React.useCallback(
    async (files: File[]) => {
      const candidates = files.filter(isSupportedImage);
      if (candidates.length < files.length) {
        onError('仅支持 PNG / JPEG / WebP 图片');
      }
      const room = MAX_CHAT_ATTACHMENTS - itemsRef.current.length;
      if (room <= 0) {
        onError(`最多附加 ${MAX_CHAT_ATTACHMENTS} 张图片`);
        return;
      }
      const accepted = candidates.slice(0, room);
      if (accepted.length < candidates.length) {
        onError(`最多附加 ${MAX_CHAT_ATTACHMENTS} 张图片，已忽略超出部分`);
      }
      if (accepted.length === 0) return;

      const controller = new AbortController();
      controllersRef.current.add(controller);
      setUploading(true);
      try {
        for (const file of accepted) {
          // 逐张压缩上传：失败一张不影响其余图片，错误即时提示
          const compressed = await compressImage(file);
          if (!aliveRef.current) return;
          const form = new FormData();
          form.append('file', compressed.blob, compressed.filename);
          const attachment = await apiUpload<Attachment>(API.attachments, form, {
            signal: controller.signal,
          });
          if (!aliveRef.current) return;
          const previewUrl = URL.createObjectURL(compressed.blob);
          urlsRef.current.add(previewUrl);
          if (!aliveRef.current) {
            releaseUrl(previewUrl);
            return;
          }
          setItems((prev) => {
            if (prev.some((item) => item.attachmentId === attachment.id)) {
              releaseUrl(previewUrl);
              return prev;
            }
            return [...prev, { attachmentId: attachment.id, previewUrl }];
          });
        }
      } catch (error) {
        if (aliveRef.current) onError(error instanceof Error ? error.message : '图片上传失败');
      } finally {
        controllersRef.current.delete(controller);
        if (aliveRef.current) setUploading(false);
      }
    },
    [onError, releaseUrl],
  );

  React.useEffect(() => {
    aliveRef.current = true;
    // 清理时使用 effect 建立时的集合引用（eslint react-hooks 对 ref.current 清理告警的常规修法）
    const controllers = controllersRef.current;
    const urls = urlsRef.current;
    return () => {
      aliveRef.current = false;
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  return { items, uploading, addFiles, remove, reset };
}
