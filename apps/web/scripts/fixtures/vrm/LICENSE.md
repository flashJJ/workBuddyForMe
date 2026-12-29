# VRM spike 测试模型（非产品资产，禁止在安装包/产品中分发）

`VRM1_Constraint_Twist_Sample.vrm` 取自 @pixiv/three-vrm 官方示例仓库（MIT）：
https://github.com/pixiv/three-vrm/blob/dev/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm

- 模型著作权：© 2022 pixiv Inc.
- 许可：VRM 1.0 License（https://vrm.dev/licenses/1.0/），允许商用与再分发；
  使用本模型进行开发取证不构成产品分发。
- 用途：仅 v2.0 M0 性能 spike（`WBFM_SPIKE=1` 门控工装）加载。
  该文件刻意置于 scripts/fixtures 而非 public/，**不进 next 静态产物与安装包**；
  产品形态的 VRM 只能由用户自行导入（见 docs/plan/v2.0/02）。
- 2026-12-30 测试夹具瘦身：仅对非法线/非保留贴图做 WebP 重编码（`apps/web/scripts/lib/vrm-textures.mjs`，q90），几何、骨骼与 morph 数据保持不变；体积 10.28MB → 8.66MB（-1.61MB）。默认 morph sparse 路径对该样本加载不兼容，未采用。
