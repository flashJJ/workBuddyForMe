'use client';

import * as React from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { SCRIPT_PROP_ACTIONS, type PetPerformanceAction } from '@wbfm/shared/schemas';
import type { BuiltTimeline, DirectorStep } from './timeline';
import { describeDirective } from './timeline';
import { PET_DIRECTOR_DRAG_TYPE } from './palette-entries';

export interface PetDirectorTimelineProps {
  steps: readonly DirectorStep[];
  built: BuiltTimeline;
  onDropDirective(directive: PetPerformanceAction): void;
  onRemove(id: string): void;
  onMove(id: string, offset: -1 | 1): void;
  onReplace(id: string, directive: PetPerformanceAction): void;
}

/** 右侧时间轴：拖入/排序/步内参数；atMs 由 buildTimeline 统一算 */
export function PetDirectorTimeline(props: PetDirectorTimelineProps) {
  const [dragging, setDragging] = React.useState(false);

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const raw = event.dataTransfer.getData(PET_DIRECTOR_DRAG_TYPE);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { directive?: PetPerformanceAction };
      if (parsed.directive) props.onDropDirective(parsed.directive);
    } catch {
      // 非法拖拽载荷：忽略
    }
  };

  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto rounded-md border border-dashed p-2 transition-colors ${
        dragging ? 'border-primary/70 bg-primary/5' : 'border-border bg-background'
      }`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      data-testid="pet-director-timeline"
    >
      {props.steps.length === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          从左侧拖入，或点击能力条目添加第一步
        </p>
      ) : (
        <ol className="space-y-1.5">
          {props.steps.map((step, index) => {
            const atMs = props.built.items[index]?.atMs ?? 0;
            // 先取 const：闭包里才能保住 union 的判别式收窄
            const directive = step.directive;
            return (
              <li
                key={step.id}
                data-testid={`pet-director-step-${index}`}
                className="flex items-start gap-2 rounded border bg-ui-card px-2 py-1.5 text-xs"
              >
                <span className="mt-0.5 w-9 shrink-0 font-mono text-[10px] text-muted-foreground">
                  {(atMs / 1000).toFixed(1)}s
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate">
                    <span className="mr-1 text-muted-foreground">#{index + 1}</span>
                    {describeDirective(directive)}
                  </p>
                  {directive.kind === 'say' && (
                    <input
                      value={directive.text}
                      maxLength={120}
                      onChange={(event) =>
                        props.onReplace(step.id, { ...directive, text: event.target.value })
                      }
                      className="h-6 w-full rounded border bg-background px-1.5 text-[11px]"
                      data-testid={`pet-director-say-${index}`}
                    />
                  )}
                  {directive.kind === 'prop' && (
                    <div className="flex items-center gap-1">
                      <select
                        value={directive.action}
                        onChange={(event) =>
                          props.onReplace(step.id, {
                            ...directive,
                            action: event.target.value as (typeof SCRIPT_PROP_ACTIONS)[number],
                          })
                        }
                        className="h-6 rounded border bg-background px-1 text-[11px]"
                        data-testid={`pet-director-prop-action-${index}`}
                      >
                        {SCRIPT_PROP_ACTIONS.map((action) => (
                          <option key={action} value={action}>
                            {action}
                          </option>
                        ))}
                      </select>
                      <select
                        value={directive.hand ?? ''}
                        onChange={(event) => {
                          const hand = event.target.value;
                          const next = { ...directive };
                          if (hand) next.hand = hand as 'left' | 'right' | 'both';
                          else delete next.hand;
                          props.onReplace(step.id, next);
                        }}
                        className="h-6 rounded border bg-background px-1 text-[11px]"
                        data-testid={`pet-director-prop-hand-${index}`}
                      >
                        <option value="">手别默认</option>
                        <option value="left">左手</option>
                        <option value="right">右手</option>
                        <option value="both">双手</option>
                      </select>
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    aria-label="上移"
                    className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                    disabled={index === 0}
                    onClick={() => props.onMove(step.id, -1)}
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="下移"
                    className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                    disabled={index === props.steps.length - 1}
                    onClick={() => props.onMove(step.id, 1)}
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="删除"
                    className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => props.onRemove(step.id)}
                    data-testid={`pet-director-remove-${index}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
