'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import { useI18n } from '@/lib/i18n/use-i18n';
import { AVATAR_MODEL_LIST } from '@/features/avatar';
import {
  useSelfRelationshipAvatars,
  type SelfRelationshipAvatarView,
} from '@/lib/hooks/assistant';

const BUILTIN_VRM_LABELS: Record<string, MessageKey> = {
  'vrm:builtin:xuetuan': 'avatar.vrm.builtinXuetuan',
  'vrm:builtin:rankaluli': 'avatar.vrm.builtinRankaluli',
  'vrm:builtin:feibi': 'avatar.vrm.builtinFeibi',
};

/** v5.16：selfKey → 可读形象名；未知 id 回落原始键 */
function avatarLabelOf(
  item: SelfRelationshipAvatarView,
  t: (key: MessageKey) => string,
): string {
  if (item.userAvatarName) return item.userAvatarName;
  const builtin = BUILTIN_VRM_LABELS[item.selfKey];
  if (builtin) return t(builtin);
  const spec = AVATAR_MODEL_LIST.find((model) => model.id === item.selfKey);
  return spec ? t(spec.label) : item.selfKey;
}

/**
 * v5.16 各形象关系概览：只读展示每个形象的等级与里程碑数。
 * 关系按 selfKey 归属，切换形象后关系面板才会显示该形象的详情。
 */
export function RelationshipAvatarsList() {
  const { t } = useI18n();
  const { data } = useSelfRelationshipAvatars();
  if (!data || data.avatars.length === 0) return null;

  return (
    <div className="space-y-1.5" data-testid="relationship-avatars">
      <div className="text-xs font-medium">{t('settings.relationship.avatarsTitle')}</div>
      <p className="text-[11px] text-muted-foreground">
        {t('settings.relationship.avatarsHint')}
      </p>
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {data.avatars.map((item) => (
          <li
            key={item.selfKey}
            data-testid={`relationship-avatar-${item.current ? 'current' : item.selfKey}`}
            className="flex items-center justify-between gap-2 rounded border bg-ui-card px-2.5 py-1.5 text-xs"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{avatarLabelOf(item, t)}</span>
              {item.current && (
                <span className="shrink-0 rounded bg-primary/5 px-1.5 py-0.5 text-[10px] text-primary">
                  {t('settings.relationship.avatarsCurrent')}
                </span>
              )}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {t(`relationship.level.${item.level}` as MessageKey)}
              {' · '}
              {t('settings.relationship.avatarsMilestones', { count: item.milestones })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
