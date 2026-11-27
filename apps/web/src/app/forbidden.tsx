import Link from 'next/link';

/** v5.7：OBS 页 token 无效时的 403 兜底（authInterrupts） */
export default function Forbidden() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-lg font-semibold">无权访问（403）</h1>
      <p className="text-sm text-muted-foreground">
        OBS 地址中的 token 无效或已轮换，请在设置页复制最新地址。
      </p>
      <Link className="text-sm underline" href="/settings">
        打开设置
      </Link>
    </main>
  );
}
