import type { Metadata } from 'next';
import { AppProviders } from './providers';
import { PerfNavDebug } from './perf-nav-debug';
import { AudioUnlockListener } from './audio-unlock';
import { themeInitScript } from '@/components/theme/theme-registry';
import { languageInitScript } from '@/lib/i18n/current-locale';
import './globals.css';

export const metadata: Metadata = {
  title: 'WorkBuddyForMe',
  description: 'WorkBuddyForMe：本地优先的私人 AI 工作台，支持多模型对话、知识库 RAG 与助手预设',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: languageInitScript }} />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var r=window.wbfm&&window.wbfm.appWindow&&window.wbfm.appWindow.getRoleSync?window.wbfm.appWindow.getRoleSync():null;if(r){document.documentElement.dataset.windowRole=r;}}catch(e){/* 无 preload 的普通浏览器或旧壳保持主布局。 */}",
          }}
        />
        {/* M4 桌宠窗：/pet 独立透明路由，head 阻塞阶段先打标（避免首帧刷不透明底色），
            CSS 据 data-pet 强制 html/body 透明；桌宠是独立 BrowserWindow，无路由跳转 */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "if(typeof location!=='undefined'&&location.pathname.indexOf('/pet')===0){document.documentElement.dataset.pet='1';}",
          }}
        />
        {/* 透明窗首帧兜底：不依赖 globals.css 加载顺序，避免桌宠窗口先刷出主题底色 */}
        <style
          dangerouslySetInnerHTML={{
            __html:
              'html[data-pet="1"],html[data-pet="1"] body{background:transparent!important;}',
          }}
        />
      </head>
      <body className="min-h-screen">
        <AppProviders>{children}</AppProviders>
        <PerfNavDebug />
        <AudioUnlockListener />
      </body>
    </html>
  );
}
