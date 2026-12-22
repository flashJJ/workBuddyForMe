'use client';

import { Copy, Play, Save, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { BuiltTimeline } from '../timeline';

export interface PetDirectorControlsProps {
  built: BuiltTimeline;
  stepCount: number;
  running: boolean;
  canPreview: boolean;
  statusText: string | null;
  programName: string;
  saving: boolean;
  onProgramNameChange: (value: string) => void;
  onPreview: () => void;
  onStop: () => void;
  onClear: () => void;
  onSave: () => void;
  onCopy: () => void;
}

/** 导演台操作条：状态、试演/停止、清空、存为小节目与分享卡 */
export function PetDirectorControls({
  built,
  stepCount,
  running,
  canPreview,
  statusText,
  programName,
  saving,
  onProgramNameChange,
  onPreview,
  onStop,
  onClear,
  onSave,
  onCopy,
}: PetDirectorControlsProps) {
  return (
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
          onClick={onStop}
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
          onClick={onPreview}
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
        disabled={stepCount === 0}
        onClick={onClear}
        data-testid="pet-director-clear"
      >
        清空
      </Button>
      <Input
        value={programName}
        onChange={(event) => onProgramNameChange(event.target.value)}
        placeholder="节目名"
        maxLength={24}
        className="h-8 w-32 text-xs"
        data-testid="pet-director-program-name"
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={saving || stepCount === 0 || !programName.trim()}
        onClick={onSave}
        data-testid="pet-director-save"
      >
        <Save className="mr-1 h-3.5 w-3.5" />
        存为小节目
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={stepCount === 0}
        onClick={onCopy}
        data-testid="pet-director-copy"
      >
        <Copy className="mr-1 h-3.5 w-3.5" />
        分享卡
      </Button>
    </div>
  );
}
