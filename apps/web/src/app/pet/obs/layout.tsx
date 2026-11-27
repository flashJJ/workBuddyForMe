import type { ReactNode } from 'react';

/** v5.7：OBS 只读布局——透明背景、无侧栏、无命中交互 */
export default function PetObsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="h-screen w-screen overflow-hidden bg-transparent" data-pet-obs="1">
      {children}
    </div>
  );
}
