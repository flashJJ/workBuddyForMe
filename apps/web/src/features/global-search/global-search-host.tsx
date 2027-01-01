'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useProjects } from '@/features/projects';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import { matchesShortcutAction } from '@/lib/shortcuts/window-shortcuts';
import { GlobalSearchDialog } from './global-search-dialog';
import { GLOBAL_SEARCH_EVENT } from './bus';

/** v4.18：全局检索宿主（命令面板 / 顶栏 / 侧栏通过事件唤起；v7.41 提供项目筛选数据） */
export function GlobalSearchHost() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const { data: projects } = useProjects({ includeArchived: true });
  const bindings = useShortcutBindings();

  React.useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesShortcutAction(event, 'globalSearch', bindings)) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener(GLOBAL_SEARCH_EVENT, onOpen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(GLOBAL_SEARCH_EVENT, onOpen);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [bindings]);

  return (
    <GlobalSearchDialog
      open={open}
      onOpenChange={setOpen}
      onOpenHit={(hit) => router.push(hit.deepLink)}
      projects={projects ?? []}
    />
  );
}
