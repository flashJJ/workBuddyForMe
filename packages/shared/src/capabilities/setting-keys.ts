import type { SettingBinding } from './types';

/**
 * v7.14：设置 key 改名/迁移别名表（旧 key → 当前 key）。
 *
 * 键格式为 `domain:旧key`，值为当前绑定；当前版本没有改名项，后续版本重命名受清单管理的
 * 设置字段时必须在这里登记旧 key → 新 key，并同步更新清单（门禁会校验目标 key 存在）。
 * 被废弃 key 只允许通过别名解析读取，不允许静默丢失。
 */
export const SETTING_KEY_ALIASES: Readonly<Record<string, SettingBinding>> = {
  // 当前无改名项：后续版本在此登记 `domain:旧key` → 当前绑定
};

export function settingFieldId(binding: SettingBinding): string {
  return `${binding.domain}:${binding.key}`;
}

export function parseSettingFieldId(fieldId: string): SettingBinding | null {
  const separator = fieldId.indexOf(':');
  if (separator <= 0) return null;
  const domain = fieldId.slice(0, separator);
  const key = fieldId.slice(separator + 1);
  if ((domain !== 'app' && domain !== 'voice') || key.length === 0) return null;
  return { domain, key };
}

/** 把可能已改名的绑定解析为当前绑定（支持链式别名，防环） */
export function resolveSettingBinding(
  binding: SettingBinding,
  aliases: Readonly<Record<string, SettingBinding>> = SETTING_KEY_ALIASES,
): SettingBinding {
  let current = binding;
  const seen = new Set<string>();
  for (;;) {
    const id = settingFieldId(current);
    if (seen.has(id)) return current;
    seen.add(id);
    const next = aliases[id];
    if (!next) return current;
    current = next;
  }
}
