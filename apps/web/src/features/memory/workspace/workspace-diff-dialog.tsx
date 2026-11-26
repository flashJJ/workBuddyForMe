'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ErrorState, Spinner } from '@/components/common/state';
import { useWorkspaceDiff } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.4：历史版本 vs 当前版本的逐行 diff（后端计算，前端只渲染） */
export function WorkspaceDiffDialog({
  assistantId,
  path,
  fromVersion,
  toVersion,
  open,
  onOpenChange,
}: {
  assistantId: string;
  path: string;
  fromVersion: number;
  toVersion: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { data, isLoading, isError } = useWorkspaceDiff(
    assistantId,
    open ? path : null,
    open ? fromVersion : null,
    open ? toVersion : null,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('memory.workspace.diffTitle')}</DialogTitle>
          <DialogDescription>
            {path} · v{fromVersion} → v{toVersion}
          </DialogDescription>
        </DialogHeader>
        {isLoading && <Spinner />}
        {isError && <ErrorState message={t('memory.workspace.diffFailed')} />}
        {data && (
          <div
            className="max-h-80 overflow-auto rounded border bg-ui-control p-2 font-mono text-xs"
            data-testid="workspace-diff"
          >
            {data.lines.length === 0 ? (
              <p className="text-muted-foreground">{t('memory.workspace.diffEmpty')}</p>
            ) : (
              data.lines.map((line, index) => (
                <div
                  key={`${line.type}-${index}`}
                  className={
                    line.type === 'add'
                      ? 'text-success'
                      : line.type === 'del'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                  }
                >
                  {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                  {line.text || ' '}
                </div>
              ))
            )}
            {data.truncated && (
              <p className="mt-1 text-warning">{t('memory.workspace.diffTruncated')}</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
