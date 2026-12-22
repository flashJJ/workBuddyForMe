'use client';

import * as React from 'react';

/** 通用开关行（复用：TTS/ASR 引擎参数、F8 主动说话设置） */
export function ToggleRow(props: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  // 本地态在离散事件内同步落 DOM（避免受控值经外部存储调度晚于点击校验造成抖动）；
  // 服务端值（含失败回滚）通过 effect 回同步
  const [localChecked, setLocalChecked] = React.useState(props.checked);
  React.useEffect(() => setLocalChecked(props.checked), [props.checked]);
  return (
    <label
      htmlFor={props.id}
      className="flex cursor-pointer items-start justify-between gap-3 disabled:opacity-50"
    >
      <span>
        <span className="block text-sm font-medium">{props.label}</span>
        <span className="block text-xs text-muted-foreground">{props.hint}</span>
      </span>
      <input
        id={props.id}
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0"
        checked={localChecked}
        disabled={props.disabled}
        onChange={(e) => {
          setLocalChecked(e.target.checked);
          props.onChange(e.target.checked);
        }}
      />
    </label>
  );
}
