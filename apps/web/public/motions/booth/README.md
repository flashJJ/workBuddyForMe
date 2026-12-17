# BOOTH 内置动作（CC0）

v7.71 U3-4：这 8 个 VRMA 片段随安装包内置，仅用于角色表演（`vrma:booth-*`），不进入默认待机池轮播。

- 来源：BOOTH 5527394「VRMA アニメーションパック」<https://booth.pm/ja/items/5527394>
- 作者：へすい/rerofumi
- 许可：**CC0 / public domain**（原始 `README.txt` L25–30：任意用途、可修改、可再分发、无需署名）
- 登记：`ASSETS-LICENSE.md`「内置动作（BOOTH CC0）」；`pnpm check:assets` 逐文件校验已登记
- 评审：U3-4 动态评审记录见 `docs/plan/v7.71/evidence/u3-4-booth8-dynamic.json`；仅 BOOTH 8 内置，Shapeweld 30 仍为 local-trial-only 不在此目录

| 文件 | SHA-256 |
|---|---|
| `001_motion_pose.vrma` | `e3b06f78b21df2fe1f26d80dd1826fd47941a891d44b46a6197f8a87de05ff2c` |
| `002_dogeza.vrma` | `fdc0cdeca81c8130c8fd4c257cae4392c58f48e3b016fe2db696b6d40823f504` |
| `003_humidai.vrma` | `62c3f543c0386feadf475d81f5d6a77f7dd21cd638892d1e0fed811cd9dedd5f` |
| `004_hello_1.vrma` | `bde5b9d83745ad520b64ff13c05fa640185dc8ba42f76392e16404572de7c3e3` |
| `005_smartphone.vrma` | `54a37ca48a1d4ffb60cfc539013f59fecd48d93375b2069c6c35b5e9f416b726` |
| `006_drinkwater.vrma` | `ba56122fecb5014f019096dcd014c0c35f1d560dcb0f6b1d55d3d66e5d69740c` |
| `007_gekirei.vrma` | `88123be97c20633b926b911c1904aae3cdc790c5416b39788b753749ba087afb` |
| `008_gatan.vrma` | `ad2a5118837bfa6789cb89383d4e0bd98bed7685158b692bbfb6662ee42ae6c9` |

未修改文件内容；与台账 `D:/caches/temp/vrma-acceptance/u3-1-merged-38-ledger.json` 的 SHA-256 逐一一致。若未来替换素材，必须同步更新 `ASSETS-LICENSE.md`、本表与 `apps/web/src/features/avatar/motion/builtin-booth.ts`。
