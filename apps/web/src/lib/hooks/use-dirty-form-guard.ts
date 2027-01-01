'use client';

import * as React from 'react';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * 表单弹窗脏值守卫（UX-02）
 *
 * 受控 Radix Dialog 的 Esc、点遮罩、右上角 X 最终都会走 `onOpenChange(false)`，
 * 因此把 `handleOpenChange` 传给 `<Dialog onOpenChange>` 即可一处覆盖全部关闭入口：
 * - 未修改（isDirty=false）：直接关闭，不弹确认；
 * - 有未保存修改：拦截并复用项目既有 `useConfirm` 二次确认；
 *   点「继续编辑」/Esc/遮罩 → 仅关闭确认框，弹窗与输入保留；
 *   点「放弃修改」→ 才真正调用父级 onOpenChange(false)；
 * - 保存成功等程序化关闭：调用 `closeWithoutGuard()`，不经过确认。
 *
 * 脏判定：调用方在打开/重置表单时用 `captureBaseline(next)` 对齐基线，
 * 之后每次渲染把当前表单值作为 `value` 传入，两者 JSON 快照不一致即视为脏。
 * 表单值须为可 JSON 序列化的普通数据（当前四类弹窗均为字符串/布尔/数字/数组的扁平结构）。
 */

export interface DirtyFormGuardOptions<T> {
  /** 受控弹窗是否打开；关闭态永不视为脏，关闭后基线自动清空 */
  open: boolean;
  /** 当前表单值（与基线比较） */
  value: T;
  /** 父级 onOpenChange：仅在未修改、用户确认放弃或 closeWithoutGuard 时收到 false */
  onOpenChange: (open: boolean) => void;
  /** 二次确认文案覆盖（默认走 common.unsavedGuard.*） */
  title?: string;
  description?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
}

export interface DirtyFormGuard<T> {
  /** 当前表单是否存在未保存修改 */
  isDirty: boolean;
  /** 打开/重置表单后调用：把基线对齐到该值（调用后 isDirty=false） */
  captureBaseline: (value: T) => void;
  /** 传给 `<Dialog onOpenChange>`：false 且脏时拦截并二次确认，true 原样透传 */
  handleOpenChange: (open: boolean) => void;
  /** 显式请求关闭（取消按钮等），等价 handleOpenChange(false) */
  requestClose: () => void;
  /** 保存成功等场景的程序化关闭：绕过守卫直接透传 onOpenChange(false) */
  closeWithoutGuard: () => void;
}

function snapshotOf(value: unknown): string {
  return JSON.stringify(value) ?? 'undefined';
}

export function useDirtyFormGuard<T>({
  open,
  value,
  onOpenChange,
  title,
  description,
  confirmText,
  cancelText,
}: DirtyFormGuardOptions<T>): DirtyFormGuard<T> {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [baseline, setBaseline] = React.useState<string | null>(null);
  const confirmingRef = React.useRef(false);

  const isDirty = open && baseline !== null && snapshotOf(value) !== baseline;

  // 关闭后清空基线：下次打开必须由调用方 captureBaseline，避免沿用上一轮快照误判
  React.useEffect(() => {
    if (!open) setBaseline(null);
  }, [open]);

  const captureBaseline = React.useCallback((next: T) => {
    setBaseline(snapshotOf(next));
  }, []);

  const closeWithoutGuard = React.useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const requestClose = React.useCallback(() => {
    if (!open || confirmingRef.current) return;
    if (!isDirty) {
      onOpenChange(false);
      return;
    }
    confirmingRef.current = true;
    void (async () => {
      try {
        const discard = await confirm({
          title: title ?? t('common.unsavedGuard.title'),
          description: description ?? t('common.unsavedGuard.description'),
          confirmText: confirmText ?? t('common.unsavedGuard.discard'),
          cancelText: cancelText ?? t('common.unsavedGuard.keepEditing'),
          // 丢弃修改不可恢复：确认钮用 destructive 语义、默认焦点落在「继续编辑」，防 Enter 误丢
          danger: true,
        });
        if (discard) onOpenChange(false);
      } finally {
        confirmingRef.current = false;
      }
    })();
  }, [open, isDirty, onOpenChange, confirm, title, description, confirmText, cancelText, t]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (next) {
        onOpenChange(true);
        return;
      }
      requestClose();
    },
    [onOpenChange, requestClose],
  );

  return { isDirty, captureBaseline, handleOpenChange, requestClose, closeWithoutGuard };
}
