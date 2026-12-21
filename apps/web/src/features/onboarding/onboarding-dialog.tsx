'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useOllamaProbe } from '@/lib/hooks/provider';
import { cn } from '@/lib/utils';
import { OllamaPanel } from './steps/ollama-panel';
import { DemoProviderPanel } from './steps/demo-provider-panel';
import { CloudQuickForm } from './v2/source-form';
import { SetupProgressList } from './v2/progress-list';
import {
  usePackageSetup,
  type CloudQuickInput,
  type SetupSource,
} from './v2/use-package-setup';

const DEFAULT_CLOUD: CloudQuickInput = {
  presetId: 'deepseek',
  apiKey: '',
  customName: '',
  customBaseUrl: '',
  customModelId: '',
};

interface Props {
  open: boolean;
  /** 跳过或完成「进入应用」均触发；由宿主写 hasOnboarded=true */
  onComplete: () => void;
}

/**
 * 首启向导 v2（v7.14）：一屏傻瓜包。
 * - 来源卡片：探测到 Ollama 在线则本地置顶；否则云端一 Key 默认；试玩明确标注本地模拟；
 * - 一键准备：连接 AI → 绑定默认模型 → 准备声音 → 应用桌面陪伴包（进度清单逐项可见）；
 * - 允许跳过，主界面「还差一步」胶囊持续兜底未完成项；老用户不自动弹（宿主门控）。
 */
export function OnboardingDialog({ open, onComplete }: Props) {
  const { t } = useI18n();
  const { data: probe } = useOllamaProbe();
  const ollamaOnline = probe?.available === true;
  const setup = usePackageSetup();
  const [source, setSource] = React.useState<SetupSource>('cloud');
  const [cloud, setCloud] = React.useState<CloudQuickInput>(DEFAULT_CLOUD);
  const [localProviderId, setLocalProviderId] = React.useState<string | null>(null);
  const touched = React.useRef(false);

  const reset = setup.reset;
  React.useEffect(() => {
    if (!open) return;
    reset();
    setSource('cloud');
    setCloud(DEFAULT_CLOUD);
    setLocalProviderId(null);
    touched.current = false;
  }, [open, reset]);

  // 探测到本机 Ollama 在线：本地来源置顶并默认选中（用户手动切过则不抢占）
  React.useEffect(() => {
    if (ollamaOnline && !touched.current && open) setSource('local');
  }, [ollamaOnline, open]);

  const selectSource = (id: SetupSource) => {
    touched.current = true;
    setSource(id);
  };

  const order: SetupSource[] = ollamaOnline
    ? ['local', 'cloud', 'demo']
    : ['cloud', 'local', 'demo'];
  const labels: Record<SetupSource, { title: string; desc: string }> = {
    cloud: {
      title: t('onboarding.v2.sourceCloud'),
      desc: t('onboarding.v2.sourceCloudDesc'),
    },
    local: {
      title: t('onboarding.v2.sourceLocal'),
      desc: t('onboarding.v2.sourceLocalDesc'),
    },
    demo: {
      title: t('onboarding.v2.sourceDemo'),
      desc: t('onboarding.v2.sourceDemoDesc'),
    },
  };

  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent
        className="max-w-2xl"
        data-testid="onboarding-dialog"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('onboarding.v2.title')}</DialogTitle>
          <DialogDescription>{t('onboarding.v2.lead')}</DialogDescription>
        </DialogHeader>

        {setup.done ? (
          <div className="space-y-3" data-testid="onboarding-done">
            <p className="text-base font-semibold">{t('onboarding.v2.doneTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('onboarding.v2.doneLead')}</p>
            <SetupProgressList steps={setup.steps} />
            <div className="flex justify-end">
              <Button type="button" onClick={onComplete} data-testid="ob-enter">
                {t('onboarding.v2.enter')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4" data-testid="onboarding-setup">
            <div className="grid gap-2 sm:grid-cols-3" role="tablist">
              {order.map((id) => {
                const active = source === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active || undefined}
                    data-testid={`ob2-source-${id}`}
                    disabled={setup.running}
                    onClick={() => selectSource(id)}
                    className={cn(
                      'rounded-md border px-3 py-2 text-left transition-colors disabled:opacity-60',
                      active
                        ? 'border-primary bg-primary/10'
                        : 'text-muted-foreground hover:bg-accent',
                    )}
                  >
                    <span className="block text-xs font-medium">{labels[id].title}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {labels[id].desc}
                    </span>
                  </button>
                );
              })}
            </div>

            {source === 'cloud' && (
              <CloudQuickForm value={cloud} onChange={setCloud} disabled={setup.running} />
            )}
            {source === 'local' && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{t('onboarding.v2.ollamaHint')}</p>
                <OllamaPanel onReady={(id) => setLocalProviderId(id)} />
              </div>
            )}
            {source === 'demo' && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{t('onboarding.v2.demoHint')}</p>
                <DemoProviderPanel onReady={() => undefined} />
              </div>
            )}

            <SetupProgressList steps={setup.steps} />

            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={setup.running}
                onClick={onComplete}
                data-testid="ob-skip"
              >
                {t('onboarding.v2.skip')}
              </Button>
              <Button
                type="button"
                disabled={setup.running}
                onClick={() => void setup.run({ source, cloud, localProviderId })}
                data-testid="ob-next"
              >
                {setup.running ? t('onboarding.v2.preparing') : t('onboarding.v2.prepare')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
