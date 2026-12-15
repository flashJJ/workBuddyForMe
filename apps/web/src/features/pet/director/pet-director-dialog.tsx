'use client';

import * as React from 'react';
import { Copy, Play, Save, Square } from 'lucide-react';
import type {
  PetPerformanceAction,
  PetPerformanceProgram,
  PetPerformanceReceipt,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/common/toast';
import { buildPaletteEntries, type PaletteEntry } from './palette-entries';
import { PetDirectorLibrary } from './pet-director-library';
import { PetDirectorPalette } from './pet-director-palette';
import { PetDirectorTimeline } from './pet-director-timeline';
import {
  appendStep,
  buildTimeline,
  formatProgramCard,
  moveStep,
  removeStep,
  replaceStep,
  type DirectorStep,
} from './timeline';
import { useDirectorManifest } from './rig/use-director-manifest';
import { useDirectorPreview } from './use-director-preview';
import { useDirectorPrograms } from './use-director-programs';

export interface PetDirectorDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

function receiptText(receipt: PetPerformanceReceipt): string {
  if (receipt.status === 'completed') return '试演完成';
  const status = receipt.status === 'aborted' ? '已中断' : '被拒绝';
  return `试演${status}：${receipt.reason ?? 'unknown'}${receipt.detail ? ` · ${receipt.detail}` : ''}`;
}

/**
 * v6.3 M3b：对话内导演台。
 *
 * 能力清单（运行时注册表）→ 拖入时间轴 → 试演/停止 → 存为小节目或复制分享卡。
 * 试演与智能体走同一条 PetPerformanceCommand 通道，不另开执行路径。
 */
export function PetDirectorDialog({ open, onOpenChange }: PetDirectorDialogProps) {
  const toast = useToast();
  const { manifest, loading, error } = useDirectorManifest(open);
  const programs = useDirectorPrograms(open);
  const preview = useDirectorPreview();
  const [steps, setSteps] = React.useState<DirectorStep[]>([]);
  const [query, setQuery] = React.useState('');
  const [sayText, setSayText] = React.useState('');
  const [programName, setProgramName] = React.useState('');
  const seq = React.useRef(0);

  const entries = React.useMemo(
    () => (manifest ? buildPaletteEntries(manifest) : []),
    [manifest],
  );
  const built = React.useMemo(() => buildTimeline(steps), [steps]);

  const addDirective = React.useCallback((directive: PetPerformanceAction) => {
    seq.current += 1;
    setSteps((prev) => appendStep(prev, { id: `s${seq.current}`, directive }));
  }, []);

  const addEntry = (entry: PaletteEntry) => {
    addDirective(entry.directive);
  };

  const addSay = () => {
    const text = sayText.trim();
    if (!text) return;
    addDirective({ kind: 'say', text });
    setSayText('');
  };

  const running = preview.state.status === 'running';
  const canPreview = built.items.length > 0 && !built.overflow && !running;

  // 关面板时如果还在演：先停，避免透明窗里继续动作
  React.useEffect(() => {
    if (!open && running) void preview.stop();
  }, [open, running, preview.stop]);

  const startPreview = () => {
    if (!canPreview) return;
    void preview.run({
      kind: 'sequence',
      items: built.items,
      totalMs: built.totalMs,
    });
  };

  const saveProgram = async () => {
    if (!programName.trim()) {
      toast.info('先给节目起个名字');
      return;
    }
    if (built.items.length === 0) return;
    try {
      const program = await programs.save({
        name: programName.trim(),
        items: built.items,
        totalMs: built.totalMs,
      });
      toast.success(`已存为「${program.name}」`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '保存失败');
    }
  };

  const loadProgram = (program: PetPerformanceProgram) => {
    seq.current += program.items.length;
    setSteps(
      program.items.map((item, index) => ({
        id: `s${seq.current - program.items.length + index + 1}`,
        directive: item.directive,
      })),
    );
    setProgramName(program.name);
    toast.success(`已装入「${program.name}」`);
  };

  const copyCard = async () => {
    try {
      await navigator.clipboard.writeText(formatProgramCard(programName, steps));
      toast.success('分享卡已复制');
    } catch {
      toast.error('复制失败（剪贴板不可用）');
    }
  };

  const statusText =
    preview.state.status === 'done'
      ? receiptText(preview.state.receipt)
      : preview.state.status === 'error'
        ? preview.state.message
        : built.overflow
          ? built.reason
          : `${steps.length} 步 · ${(built.totalMs / 1000).toFixed(1)}s`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[88vh] w-[min(960px,94vw)] max-w-none flex-col gap-2 p-0"
        data-testid="pet-director"
      >
        <DialogHeader className="px-4 pt-4 text-left">
          <DialogTitle>导演台</DialogTitle>
          <DialogDescription>
            能力清单来自运行时注册表；试演与智能体走同一条表演指令通道。
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 gap-2 px-4" style={{ height: '58vh', gridTemplateColumns: '300px 1fr' }}>
          {manifest ? (
            <PetDirectorPalette
              entries={entries}
              query={query}
              onQueryChange={setQuery}
              onAdd={addEntry}
              sayText={sayText}
              onSayTextChange={setSayText}
              onAddSay={addSay}
              maxSayChars={manifest.say.maxChars}
            />
          ) : (
            <div className="flex items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">
              {error ?? (loading ? '加载能力清单…' : '能力清单不可用')}
            </div>
          )}

          <div className="flex min-h-0 flex-col gap-2">
            <PetDirectorTimeline
              steps={steps}
              built={built}
              onDropDirective={addDirective}
              onRemove={(id) => setSteps((prev) => removeStep(prev, id))}
              onMove={(id, offset) => setSteps((prev) => moveStep(prev, id, offset))}
              onReplace={(id, directive) => setSteps((prev) => replaceStep(prev, id, directive))}
            />

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`mr-auto text-[11px] ${built.overflow ? 'text-destructive' : 'text-muted-foreground'}`}
                data-testid="pet-director-status"
              >
                {statusText}
              </span>
              {running ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void preview.stop()}
                  data-testid="pet-director-stop"
                >
                  <Square className="mr-1 h-3.5 w-3.5" />
                  停止
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canPreview}
                  onClick={startPreview}
                  data-testid="pet-director-preview"
                >
                  <Play className="mr-1 h-3.5 w-3.5" />
                  试演
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={steps.length === 0}
                onClick={() => setSteps([])}
                data-testid="pet-director-clear"
              >
                清空
              </Button>
              <Input
                value={programName}
                onChange={(event) => setProgramName(event.target.value)}
                placeholder="节目名"
                maxLength={24}
                className="h-8 w-32 text-xs"
                data-testid="pet-director-program-name"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={programs.saving || steps.length === 0 || !programName.trim()}
                onClick={() => void saveProgram()}
                data-testid="pet-director-save"
              >
                <Save className="mr-1 h-3.5 w-3.5" />
                存为小节目
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={steps.length === 0}
                onClick={() => void copyCard()}
                data-testid="pet-director-copy"
              >
                <Copy className="mr-1 h-3.5 w-3.5" />
                分享卡
              </Button>
            </div>
          </div>
        </div>

        <PetDirectorLibrary
          programs={programs.programs}
          loading={programs.loading}
          onLoad={loadProgram}
          onRemove={(id) => void programs.remove(id).catch(() => toast.error('删除失败'))}
        />
      </DialogContent>
    </Dialog>
  );
}
