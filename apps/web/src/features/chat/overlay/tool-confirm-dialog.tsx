'use client';

import * as React from 'react';
import type { PermissionLevel } from '@wbfm/shared/types';
import type { SsePayloadMap } from '@wbfm/shared/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  createGestureBinding,
  readGestureSelection,
  type GestureBinding,
} from './tool-confirm/gesture-binding';

type GestureAction = 'once' | 'task' | 'always';

interface Props {
  open: boolean;
  tool: string;
  permission: PermissionLevel;
  argsSummary: string;
  /** v2.30：能力安装审批详情（仅 capability_install） */
  details?: SsePayloadMap['tool_confirmation_required']['details'];
  /** v7.10 Task 2：桌面动作审批展示字段 */
  actionSummary?: string;
  targetSummary?: string;
  scopeSummary?: string;
  expiresAt?: string;
  irreversibleHint?: string;
  submitting: boolean;
  /** v0.7 M2：是否存在任务作用域（对话已建立），决定「本任务内允许」按钮可用性 */
  taskScopeAvailable: boolean;
  /** v1.4 M4：请求来源（协作 Executor 发起时标注） */
  origin?: 'agent';
  /** v1.4 M4：隐藏「一直允许」（Flow 上下文无助手作用域） */
  hideAllowAlways?: boolean;
  onOpenChange: (open: boolean) => void;
  /** 用户点击拒绝 / 本次允许 / 本任务内允许 / 一直允许；返回 false 时保持弹窗 */
  onSubmit: (action: 'allow' | 'deny', remember?: 'assistant' | 'all' | 'task') => Promise<boolean>;
}

export function ToolConfirmDialog({ open, tool, permission, argsSummary, details, actionSummary, targetSummary, scopeSummary, expiresAt, irreversibleHint, submitting, taskScopeAvailable, origin, hideAllowAlways, onOpenChange, onSubmit }: Props) {
  const { t } = useI18n();
  // 未知权限等级回退展示枚举原值（write/danger 走本地化文案）
  const permissionVariant = permission === 'danger' ? 'danger' : 'warning';
  const permissionLabel =
    permission === 'write'
      ? t('chat.toolConfirm.permissionWrite')
      : permission === 'danger'
        ? t('chat.toolConfirm.permissionDanger')
        : permission;

  const handleDeny = async () => {
    await onSubmit('deny');
    // deny 不弹 toast，直接关闭；若失败则保持打开
  };

  const handleAllowOnce = async () => {
    await onSubmit('allow');
  };

  const handleAllowTask = async () => {
    await onSubmit('allow', 'task');
  };

  const handleAllowAlways = async () => {
    await onSubmit('allow', 'assistant');
  };

  // v7.38 P0-1：允许类按钮要求真实指针手势（v7.38 候选 27）；拒绝保持普通点击。
  const bindingsRef = React.useRef<Partial<Record<GestureAction, GestureBinding>>>({});
  const bindingOf = (key: GestureAction): GestureBinding => {
    let binding = bindingsRef.current[key];
    if (!binding) {
      binding = createGestureBinding();
      bindingsRef.current[key] = binding;
    }
    return binding;
  };
  const resetGestures = React.useCallback(() => {
    Object.values(bindingsRef.current).forEach((binding) => binding?.cancel());
  }, []);
  React.useEffect(() => {
    if (!open) resetGestures();
  }, [open, resetGestures]);
  React.useEffect(() => {
    resetGestures();
  }, [tool, argsSummary, resetGestures]);

  const gestureHandlers = (key: GestureAction, run: () => Promise<void> | void) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      const native = event.nativeEvent as PointerEvent;
      bindingOf(key).begin({
        isTrusted: native.isTrusted,
        button: native.button,
        ...(typeof native.pointerId === 'number' ? { pointerId: native.pointerId } : {}),
        selection: readGestureSelection(),
      });
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      const native = event.nativeEvent as MouseEvent & { pointerId?: number };
      const accepted = bindingOf(key).accept({
        isTrusted: native.isTrusted,
        button: event.button,
        detail: event.detail,
        ...(typeof native.pointerId === 'number' ? { pointerId: native.pointerId } : {}),
        selection: readGestureSelection(),
      });
      if (!accepted) return;
      void run();
    },
  });

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !submitting) onOpenChange(false); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t('chat.toolConfirm.title')}
            <Badge variant={permissionVariant}>{permissionLabel}</Badge>
          </DialogTitle>
          <DialogDescription>
            {t('chat.toolConfirm.description')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {origin === 'agent' && (
            <div
              data-testid="tool-confirm-origin"
              className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-300"
            >
              {t('agents.confirm.origin')}
            </div>
          )}
          <div className="rounded-md bg-muted p-3 text-sm font-mono break-all">{tool}</div>
          {details && (
            <div
              className="rounded-md border bg-muted/40 p-3 text-sm"
              data-testid="capability-install-details"
            >
              <p className="font-medium">{details.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t('chat.toolConfirm.capabilitySource')}：{details.source} ·{' '}
                {t('chat.toolConfirm.capabilityVersion')}：{details.version} ·{' '}
                {t('chat.toolConfirm.capabilityToolCount', { count: details.toolNames.length })}
              </p>
              <details className="mt-1 text-xs text-muted-foreground">
                <summary className="cursor-pointer">{t('chat.toolConfirm.capabilityDetails')}</summary>
                <ul className="mt-1 space-y-0.5">
                  <li>
                    {t('chat.toolConfirm.capabilitySignature')}：{details.signatureStatus ?? '—'}
                  </li>
                  <li>
                    {t('chat.toolConfirm.capabilityPermissions')}：
                    {details.permissions.length > 0 ? details.permissions.join('、') : '—'}
                  </li>
                  <li>
                    {t('chat.toolConfirm.capabilityEffects')}：
                    {details.effects.length > 0 ? details.effects.join('、') : '—'}
                  </li>
                  <li>
                    {t('chat.toolConfirm.capabilityTools')}（{details.toolNames.length}）：
                    {details.toolNames.length > 0
                      ? details.toolNames.join('、')
                      : t('chat.toolConfirm.capabilityNoTools')}
                  </li>
                </ul>
              </details>
            </div>
          )}
          {argsSummary && (
            <div className="text-sm text-muted-foreground space-y-1">
              <div className="text-xs font-medium text-foreground">{t('chat.toolConfirm.argsSummaryLabel')}</div>
              <div
                className="max-h-40 overflow-y-auto rounded-md bg-muted/60 p-2 break-all"
                data-testid="tool-confirm-args"
              >
                {argsSummary}
              </div>
            </div>
          )}
          {(actionSummary || targetSummary || scopeSummary || expiresAt || irreversibleHint) && (
            <div
              data-testid="tool-confirm-desktop-details"
              className="space-y-1 rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground"
            >
              {actionSummary && (
                <p><span className="font-medium text-foreground">{t('chat.toolConfirm.actionLabel')}：</span>{actionSummary}</p>
              )}
              {targetSummary && (
                <p><span className="font-medium text-foreground">{t('chat.toolConfirm.targetLabel')}：</span>{targetSummary}</p>
              )}
              {scopeSummary && (
                <p><span className="font-medium text-foreground">{t('chat.toolConfirm.scopeLabel')}：</span>{scopeSummary}</p>
              )}
              {expiresAt && (
                <p><span className="font-medium text-foreground">{t('chat.toolConfirm.expiresAtLabel')}：</span>{expiresAt}</p>
              )}
              {irreversibleHint && (
                <p className="text-destructive"><span className="font-medium">{t('chat.toolConfirm.irreversibleLabel')}：</span>{irreversibleHint}</p>
              )}
            </div>
          )}
          {/* v7.60：提示独占一行，避免与按钮挤在同一 flex 行被压成竖排/裁切 */}
          <p data-testid="tool-confirm-gesture-hint" className="text-xs text-muted-foreground">
            {t('chat.toolConfirm.gestureRequired')}
          </p>
        </div>
        <DialogFooter className="gap-2 sm:flex-wrap" data-testid="tool-confirm-footer">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={handleDeny} disabled={submitting}>
            {t('chat.toolConfirm.deny')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            {...gestureHandlers('once', handleAllowOnce)}
            disabled={submitting}
          >
            {t('chat.toolConfirm.allowOnce')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            {...gestureHandlers('task', handleAllowTask)}
            disabled={submitting || !taskScopeAvailable}
            title={
              taskScopeAvailable
                ? t('chat.toolConfirm.allowTaskTitle')
                : t('chat.toolConfirm.taskUnavailableTitle')
            }
          >
            {t('chat.toolConfirm.allowTask')}
          </Button>
          {!hideAllowAlways && (
            <Button
              type="button"
              className="w-full sm:w-auto"
              {...gestureHandlers('always', handleAllowAlways)}
              disabled={submitting}
            >
              {t('chat.toolConfirm.allowAlways')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
