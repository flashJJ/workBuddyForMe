'use client';

import * as React from 'react';
import type { WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v6.5 M4：键盘焦点可见统一走 inset ring，贴边时不被裁切 */
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/**
 * v6.4 M1：私聊独立窗自绘标题栏。
 *
 * 整条为拖拽区（frameless），按钮区 no-drag 且保留键盘焦点与 aria-label；
 * 没有 preload 桥（普通浏览器）时不渲染，由调用方回落到常规 ChatHeader。
 * v6.5 M2：置顶/重置位置按钮仅在桥提供对应方法时渲染（旧桌面端自动隐藏）。
 * v6.5 M3：静音按钮只影响本窗播报，状态由调用方（语音门控）持有。
 */
export function PetChatTitleBar({
  bridge,
  muted = false,
  onToggleMuted,
}: {
  bridge: WbfmPetChatWindowBridge | null;
  muted?: boolean;
  onToggleMuted?: () => void;
}) {
  const { t } = useI18n();
  const [pinned, setPinned] = React.useState(false);

  // 挂载后同步一次窗口状态；旧壳没有 getState 时保持默认（不置顶）
  React.useEffect(() => {
    if (!bridge?.getState) return;
    let alive = true;
    void bridge.getState().then(
      (state) => {
        if (alive && state) setPinned(state.pinned);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [bridge]);

  if (!bridge) return null;

  const togglePin = async () => {
    if (!bridge.setPinned) return;
    try {
      const state = await bridge.setPinned(!pinned);
      setPinned(state.pinned);
    } catch {
      // 旧桌面端/IPC 失败：保持原状态，不弹错
    }
  };

  return (
    <header
      data-testid="pet-chat-title-bar"
      className="flex h-9 shrink-0 select-none items-center justify-between border-b border-border bg-ui-card pl-3"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <p className="truncate text-sm font-medium">{t('pet.chatWindow.title')}</p>
      <div
        role="toolbar"
        aria-label={t('pet.chatWindow.tools')}
        className="flex h-full items-stretch"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {bridge.setMuted && bridge.getState && onToggleMuted ? (
          <button
            type="button"
            aria-label={muted ? t('pet.chatWindow.unmute') : t('pet.chatWindow.mute')}
            aria-pressed={muted}
            title={muted ? t('pet.chatWindow.unmute') : t('pet.chatWindow.mute')}
            data-testid="pet-chat-title-mute"
            onClick={onToggleMuted}
            className={`${
              muted
                ? 'px-2 text-xs text-foreground transition-colors hover:bg-muted bg-muted'
                : 'px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
            } ${FOCUS_RING}`}
          >
            {t('pet.chatWindow.mute')}
          </button>
        ) : null}
        {bridge.setPinned && bridge.getState ? (
          <button
            type="button"
            aria-label={t('pet.chatWindow.pin')}
            aria-pressed={pinned}
            title={pinned ? t('pet.chatWindow.unpin') : t('pet.chatWindow.pin')}
            data-testid="pet-chat-title-pin"
            onClick={() => void togglePin()}
            className={`${
              pinned
                ? 'px-2 text-xs text-foreground transition-colors hover:bg-muted bg-muted'
                : 'px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
            } ${FOCUS_RING}`}
          >
            {t('pet.chatWindow.pin')}
          </button>
        ) : null}
        {bridge.resetPosition ? (
          <button
            type="button"
            aria-label={t('pet.chatWindow.resetPosition')}
            title={t('pet.chatWindow.resetPosition')}
            data-testid="pet-chat-title-reset"
            onClick={() => void bridge.resetPosition?.()}
            className={`px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${FOCUS_RING}`}
          >
            {t('pet.chatWindow.resetShort')}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={t('pet.chatWindow.workbench')}
          title={t('pet.chatWindow.workbench')}
          data-testid="pet-chat-title-workbench"
          onClick={() => bridge.focusMain()}
          className={`px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${FOCUS_RING}`}
        >
          {t('pet.chatWindow.workbenchShort')}
        </button>
        <button
          type="button"
          aria-label={t('pet.chatWindow.minimize')}
          title={t('pet.chatWindow.minimize')}
          data-testid="pet-chat-title-minimize"
          onClick={() => bridge.minimize()}
          className={`w-10 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${FOCUS_RING}`}
        >
          —
        </button>
        <button
          type="button"
          aria-label={t('pet.chatWindow.close')}
          title={t('pet.chatWindow.close')}
          data-testid="pet-chat-title-close"
          onClick={() => void bridge.close()}
          className={`w-10 text-base text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground ${FOCUS_RING}`}
        >
          ×
        </button>
      </div>
    </header>
  );
}
