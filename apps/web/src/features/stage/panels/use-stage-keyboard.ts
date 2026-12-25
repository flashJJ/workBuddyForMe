'use client';

import * as React from 'react';
import { toggleStageFullscreen } from '../stage-view/stage-bridge';

/** v6.0 M5：舞台键盘快捷键（H/F11/Esc），从 stage-root 拆出 */
export function useStageKeyboard(
  controller: {
    toggleUi: () => void;
    handleEsc: () => 'defocused' | 'shown' | 'exited';
  },
  exitStage: () => void,
): void {
  const { toggleUi, handleEsc } = controller;
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'h' || event.key === 'H') {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        event.preventDefault();
        toggleUi();
      } else if (event.key === 'F11') {
        event.preventDefault();
        void toggleStageFullscreen();
      } else if (event.key === 'Escape') {
        const result = handleEsc();
        if (result === 'exited') exitStage();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleEsc, toggleUi, exitStage]);
}
