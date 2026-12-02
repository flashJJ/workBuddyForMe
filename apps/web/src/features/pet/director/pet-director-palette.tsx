'use client';

import * as React from 'react';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  PALETTE_GROUPS,
  PALETTE_GROUP_LABELS,
  PET_DIRECTOR_DRAG_TYPE,
  filterPaletteEntries,
  type PaletteEntry,
} from './palette-entries';

export interface PetDirectorPaletteProps {
  entries: readonly PaletteEntry[];
  query: string;
  onQueryChange(value: string): void;
  onAdd(entry: PaletteEntry): void;
  sayText: string;
  onSayTextChange(value: string): void;
  onAddSay(): void;
  maxSayChars: number;
}

/**
 * 左侧能力清单：搜索 + 分组 + 点击/拖拽源。
 * 拖拽载荷只带条目本身，时间轴负责落点。
 */
export function PetDirectorPalette(props: PetDirectorPaletteProps) {
  const visible = React.useMemo(
    () => filterPaletteEntries(props.entries, props.query),
    [props.entries, props.query],
  );

  return (
    <div className="flex min-h-0 flex-col gap-2 rounded-md border bg-muted/20 p-2" data-testid="pet-director-palette">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          placeholder="搜索动作 / 道具 / 机位"
          className="h-8 pl-7 text-xs"
          data-testid="pet-director-search"
        />
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          value={props.sayText}
          onChange={(event) => props.onSayTextChange(event.target.value.slice(0, props.maxSayChars))}
          placeholder="加一句台词"
          className="h-8 text-xs"
          data-testid="pet-director-say-input"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0 px-2"
          disabled={!props.sayText.trim()}
          onClick={props.onAddSay}
          data-testid="pet-director-say-add"
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {PALETTE_GROUPS.map((group) => {
          const items = visible.filter((entry) => entry.group === group);
          if (items.length === 0) return null;
          return (
            <section key={group} data-testid={`pet-director-group-${group}`}>
              <h4 className="mb-1 text-[11px] font-medium text-muted-foreground">
                {PALETTE_GROUP_LABELS[group]}
              </h4>
              <div className="flex flex-wrap gap-1">
                {items.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData(PET_DIRECTOR_DRAG_TYPE, JSON.stringify(entry));
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => props.onAdd(entry)}
                    title={`${PALETTE_GROUP_LABELS[entry.group]} · ${entry.label}`}
                    data-testid={`pet-director-entry-${entry.key}`}
                    className="cursor-grab rounded border bg-ui-control px-2 py-1 text-[11px] text-foreground transition-colors hover:border-primary/60 hover:text-primary active:cursor-grabbing"
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
        {visible.length === 0 && (
          <p className="py-6 text-center text-[11px] text-muted-foreground">没有匹配的能力</p>
        )}
      </div>
    </div>
  );
}
