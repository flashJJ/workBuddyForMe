'use client';

import * as React from 'react';
import type { FullUpdaterStatus, UpdateChannel, UpdateStatus } from '@wbfm/shared/updater';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useToast } from '@/components/common/toast';
import { openShortcutsOverlay } from '@/features/shortcuts';
import { reopenOnboarding } from '@/features/onboarding';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useIntl } from '@/lib/i18n/use-intl';
import { TtfvPanel } from './ttfv-panel';
import { DiagnosticsExportButton } from './diagnostics-export-button';
import { SecretRotationButton } from './secret-rotation-button';
import { ComplianceNotice, Live2DLicenseNotice } from './about/about-notices';

const RELEASES_URL = 'https://github.com/flashJJ/workBuddyForMe/releases';

/** 取 preload 注入的 updater 桥；纯浏览器/SSR 返回 undefined */
function useUpdaterBridge() {
  return React.useMemo(() => (typeof window !== 'undefined' ? window.wbfm?.updater : undefined), []);
}

/** 拉取 + 订阅 updater 状态；无桥时返回 null（调用方降级渲染） */
function useUpdaterStatus() {
  const bridge = useUpdaterBridge();
  const [status, setStatus] = React.useState<FullUpdaterStatus | null>(null);

  React.useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.getStatus().then((s) => {
      if (active) setStatus(s);
    });
    const off = bridge.onEvent((payload: UpdateStatus) => {
      setStatus((prev) => (prev ? { ...prev, status: payload } : prev));
    });
    return () => {
      active = false;
      off();
    };
  }, [bridge]);

  const refresh = React.useCallback(async () => {
    if (!bridge) return;
    const s = await bridge.getStatus();
    setStatus(s);
  }, [bridge]);

  return { bridge, status, setStatus, refresh };
}

/** v1.2 M5：关于面板快捷入口（重放向导 / 快捷键浮层 / 帮助中心锚点），两个渲染分支共用 */
function AboutQuickLinks() {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="about-quick-links">
      <Button type="button" variant="outline" size="sm" onClick={reopenOnboarding} data-testid="about-replay-wizard">
        {t('about.replayWizard')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => openShortcutsOverlay()}
        data-testid="about-shortcuts"
      >
        {t('shortcuts.title')}
      </Button>
      <a
        href="#help-center"
        className="inline-flex h-8 items-center rounded-md border px-3 text-xs hover:bg-accent"
        data-testid="about-help"
      >
        {t('about.helpCenter')}
      </a>
    </div>
  );
}

export function AboutPanel() {
  const { t } = useI18n();
  const intl = useIntl();
  const toast = useToast();
  const { bridge, status, setStatus, refresh } = useUpdaterStatus();
  const [checking, setChecking] = React.useState(false);

  const statusText = (state: UpdateStatus): string => {
    switch (state.state) {
      case 'idle':
        return t('about.status.idle');
      case 'checking':
        return t('about.status.checking');
      case 'available':
        return t('about.status.available', { version: state.version });
      case 'not-available':
        return t('about.status.notAvailable');
      case 'downloading':
        return t('about.status.downloading', { percent: state.percent });
      case 'downloaded':
        return t('about.status.downloaded', { version: state.version });
      case 'error':
        return t('about.status.error', { message: state.message });
    }
  };

  // 无桥（纯浏览器/SSR）：仅渲染提示，避免页面布局空洞
  if (!bridge || !status) {
    return (
      <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="about-panel">
        <h3 className="font-medium">{t('about.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('about.desktopOnly')}</p>
        <AboutQuickLinks />
        <DiagnosticsExportButton />
        <SecretRotationButton />
        <TtfvPanel />
        <Live2DLicenseNotice />
        <ComplianceNotice />
      </section>
    );
  }

  const handleCheck = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await bridge.check();
      await refresh();
      const cur = await bridge.getStatus();
      if (cur.status.state === 'not-available') toast.info(t('about.upToDate'));
      else if (cur.status.state === 'error') {
        toast.error(t('about.checkFailed', { message: cur.status.message }));
      }
    } finally {
      setChecking(false);
    }
  };

  const handleChannel = async (channel: UpdateChannel) => {
    const next = await bridge.setChannel(channel);
    setStatus(next);
    toast.info(
      t('about.channelSwitched', {
        channel: channel === 'beta' ? t('about.channelBeta') : t('about.channelStable'),
      }),
    );
  };

  const handleInstall = () => {
    void bridge.install();
  };

  const downloaded = status.status.state === 'downloaded';

  return (
    <section className="space-y-4 rounded-lg border bg-ui-card p-4" data-testid="about-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-medium">{t('about.title')}</h3>
      </div>

      <AboutQuickLinks />

      <DiagnosticsExportButton />

      <SecretRotationButton />

      <TtfvPanel />

      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <span className="block text-xs text-muted-foreground">
            {t('about.currentVersion')}
          </span>
          <span className="font-mono" data-testid="about-version">
            v{status.version}
          </span>
        </div>
        <div>
          <span className="block text-xs text-muted-foreground">{t('about.lastCheck')}</span>
          <span>
            {status.lastCheckAt
              ? intl.formatDateTime(status.lastCheckAt)
              : t('about.lastCheckNever')}
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="updater-channel">{t('about.channelLabel')}</Label>
        <SimpleSelect
          id="updater-channel"
          data-testid="updater-channel"
          value={status.channel}
          onValueChange={(v) => void handleChannel(v as UpdateChannel)}
          disabled={!status.enabled}
        >
          <option value="stable">{t('about.channelStableOption')}</option>
          <option value="beta">{t('about.channelBetaOption')}</option>
        </SimpleSelect>
        {!status.enabled && (
          <p className="text-xs text-muted-foreground">{t('about.devModeHint')}</p>
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          onClick={() => void handleCheck()}
          disabled={!status.enabled || checking || downloaded}
          data-testid="updater-check"
        >
          {checking ? t('about.checking') : t('about.checkUpdate')}
        </Button>
        {downloaded && (
          <Button type="button" onClick={handleInstall} data-testid="updater-install">
            {t('about.installAndRestart')}
          </Button>
        )}
        <span className="text-sm text-muted-foreground" data-testid="updater-status">
          {statusText(status.status)}
        </span>
      </div>

      {status.status.state === 'error' && (
        <p className="text-xs text-muted-foreground">
          {t('about.releaseHintBefore')}{' '}
          <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="text-primary underline">
            {t('about.releaseLink')}
          </a>{' '}
          {t('about.releaseHintAfter')}
        </p>
      )}

      <Live2DLicenseNotice />
      <ComplianceNotice />
    </section>
  );
}
