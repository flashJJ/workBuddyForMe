'use client';

import * as React from 'react';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  readShortcutBindings,
  subscribeShortcutBindings,
  type ShortcutBindings,
} from './shortcut-bindings';

/** 订阅窗口内主快捷键绑定（初始默认，挂载后读 localStorage；写入/重置即时同步到所有宿主） */
export function useShortcutBindings(): ShortcutBindings {
  const [bindings, setBindings] = React.useState<ShortcutBindings>(DEFAULT_SHORTCUT_BINDINGS);
  React.useEffect(() => {
    const sync = () => setBindings(readShortcutBindings(window.localStorage));
    sync();
    return subscribeShortcutBindings(sync);
  }, []);
  return bindings;
}
