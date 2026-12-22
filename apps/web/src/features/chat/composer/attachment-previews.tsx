/** 输入区附件预览（批次 20 从 composer.tsx 外提，守 260 行预警） */
import { useI18n } from '@/lib/i18n/use-i18n';
import type { useAttachmentUpload } from '../hooks/use-attachment-upload';

export function AttachmentPreviews(props: {
  items: ReturnType<typeof useAttachmentUpload>['items'];
  onRemove: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2 pb-2" data-testid="attachment-previews">
      {props.items.map((item) => (
        <div key={item.attachmentId} className="group relative h-16 w-16">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.previewUrl}
            alt={t('chat.composer.attachmentAlt')}
            className="h-16 w-16 rounded-md border object-cover"
          />
          <button
            type="button"
            aria-label={t('chat.composer.removeImageAria')}
            className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-xs text-background opacity-80 hover:opacity-100"
            onClick={() => props.onRemove(item.attachmentId)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
