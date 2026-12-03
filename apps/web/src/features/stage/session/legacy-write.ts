/**
 * @deprecated v6.13 M2 过渡开关：只保留一个版本，v6.14 删除（连同本文件与剧本/presence 两处分支）。
 *
 * true = 剧本/presence 直接写控制器、会话只观测（v6.12 行为，用于回滚比对）；
 * false（默认）= 会话是唯一写入口。门禁 check-patterns 的 P9 规则禁止新增引用。
 */
export const LEGACY_DIRECT_WRITE: boolean = false;
