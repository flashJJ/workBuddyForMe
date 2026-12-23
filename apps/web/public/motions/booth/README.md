# BOOTH 内置动作（CC0）

v7.71 U3-4 / U3-4b：共 29 个 VRMA 片段随安装包内置，仅用于角色表演（`vrma:booth-*`），不进入默认待机池轮播；Shapeweld 30 仍为 `local-trial-only`，不在此目录。

## 一、U3-4：BOOTH 8（BOOTH 5527394）

- 来源：BOOTH 5527394「VRMA アニメーションパック」<https://booth.pm/ja/items/5527394>
- 作者：へすい/rerofumi
- 许可：**CC0 / public domain**（原始 `README.txt` L25–30：任意用途、可修改、可再分发、无需署名）
- 登记：`ASSETS-LICENSE.md`「内置动作（BOOTH CC0）」；`pnpm check:assets` 逐文件校验已登记
- 评审：U3-4 动态评审记录见 `docs/plan/archive/v7/v7.71/evidence/u3-4-booth8-dynamic.json`；U3-4 批仅 BOOTH 8 内置，Shapeweld 30 仍为 local-trial-only 不在此目录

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

## 二、U3-4b：BOOTH CC0 追加精选 21 条（2026-12-18 用户确认）

三包均明确 **CC0 1.0**（可商用、修改、再分发、无需署名）；以下 21 条由原包文件改名为 `r2_<包>_*.vrma` 后内置，**文件内容未修改**，SHA-256 与合并台账 `D:/caches/temp/vrma-acceptance/u3-1-merged-162-ledger.json` 及 `docs/plan/archive/v7/v7.71/evidence/u3-4-cc0-round2-inventory.json` 一致。`access` 仅 `preview,story`，`usage` 为 `gesture/reaction/story/locomotion`，不进入默认待机池。

### 来源与许可

| 包 | 商品 | 作者 | 许可依据 |
|---|---|---|---|
| 9262554 | 【無料：CC0】VRMA（VRM用モーションファイル77個詰合せ）<https://booth.pm/ja/items/9262554> | 長生万屋（ながいきよろずや） | 商品页：「CC0で個人・法人問わず商用フリー」 |
| 6412084 | [CC0]Sachi VRMA 1 <https://booth.pm/ja/items/6412084> | sashii | 商品页 + `README.txt`：「CC0ライセンスにします」（作者自述品质较低） |
| 7861818 | [CC0]retargetingしたVRMアニメーション <https://booth.pm/ja/items/7861818> | sashii | 商品页 + `README_ja.txt` 沿用原 CC0（itch.io Josie 源页确认 CC0） |

### 内置文件清单

| 内置文件 | 显示名 | usage | 时长(s) | 包 | 原相对路径 | SHA-256 |
|---|---|---|---|---|---|---|
| `r2_926_explain.vrma` | BOOTH · 解释说明 | gesture | 7.95 | 9262554 | `待機/Standing, gesture with both hands as if explaining something.vrma` | `6f0363dbd85b0c8395a99b849327366ba25505d4c3731b82b2dda47b0705ce1c` |
| `r2_926_shy.vrma` | BOOTH · 害羞站立 | gesture | 10.95 | 9262554 | `待機/Standing shyly, hands clasped behind the back, gently swayin.vrma` | `6133564d4020c634c959d252a817a4cfe42a9048e0491e1490e14dfba427678d` |
| `r2_926_bow.vrma` | BOOTH · 礼貌鞠躬 | reaction | 13.95 | 9262554 | `待機/Standing, bow politely, then raise the head with a warm smil.vrma` | `14c43044e2573ee6ed50ba8cda851cb78908ce6d0461ede2e44b7409768f3e96` |
| `r2_926_wave.vrma` | BOOTH · 开心挥手 | gesture | 7.95 | 9262554 | `立ち/Standing, greet happily with a large wave..vrma` | `1104e609e8fbc3580149af21ff48a575f3041cdaf96d1e79c29fd7e7d52082f6` |
| `r2_926_clap.vrma` | BOOTH · 拍手 | reaction | 10.95 | 9262554 | `立ち/Standing with a bright smile, clapping both hands quickly an.vrma` | `ba80d23571603b081c52e7fb91e9c9407b58cdf1a66a44340ee015213c9924cc` |
| `r2_926_heart.vrma` | BOOTH · 比心 | gesture | 7.95 | 9262554 | `立ち/Standing with one hand making a small heart gesture near the.vrma` | `51e26723ee8849554e5b84614e75ef0141909bcbe3dbecebbce7c9b00c9672b5` |
| `r2_926_surprise.vrma` | BOOTH · 惊讶捂嘴 | reaction | 10.95 | 9262554 | `立ち/Standing, cover the mouth with both hands in surprise and ta.vrma` | `0f522255cddc72bf72ef5da61328e1bf08666915536a0d83d79b47b06a51fadc` |
| `r2_926_cheer.vrma` | BOOTH · 加油握拳 | reaction | 7.95 | 9262554 | `立ち/Standing, make a small double fist pump with a joyful expres.vrma` | `3747ebe4dfdec27b8ee7c3ac03419f3f210bbd38eafdadb074343dcbd5ce7398` |
| `r2_926_sit_nod.vrma` | BOOTH · 坐地点头 | gesture | 7.95 | 9262554 | `座り/Sitting on the ground with hips touching the floor, nod with.vrma` | `9af48a17a09abb2a2762b30e96262b3e4395ff9016a59717282f6c3404824857` |
| `r2_926_sit_smile.vrma` | BOOTH · 坐地微笑 | gesture | 10.95 | 9262554 | `座り/Sitting on the ground with hips touching the floor, smile ge.vrma` | `e2b2fd5a8875d796c4ad48328b2a4850962113bba7959fa335bd108cd2528452` |
| `r2_926_dance_soft.vrma` | BOOTH · 轻柔舞步 | story | 8 | 9262554 | `ダンス/Dance with controlled hip circles, graceful torso isolations.vrma` | `b6b0ca101c066d01cc86b1847be3547d2b5d4562a2f31c573ff2594dd5d109b5` |
| `r2_926_dance_upbeat.vrma` | BOOTH · 轻快舞蹈 | story | 8 | 9262554 | `ダンス/Standing, perform a playful upbeat dance with quick footwork.vrma` | `d305e4b02110ad1fe2e32ab48657ab3a67b07e6c41e1a2fc63a37b967e48ddc3` |
| `r2_926_walk.vrma` | BOOTH · 轻快漫步 | locomotion | 8 | 9262554 | `移動/Cheerful casual walk, light steps, gentle arm swing, soft sm.vrma` | `8f7b7c42b6cf606f14d14cdeefd4ab342c33c370de4891f617ebdd664267accc` |
| `r2_926_run.vrma` | BOOTH · 快速奔跑 | locomotion | 5 | 9262554 | `移動/Fast run, focused expression, natural arm swing..vrma` | `d2b0b5ae8a4d0a3ae43586cf1a055cd130af1b77d50ee1c4536411cc234d7a1b` |
| `r2_641_wave.vrma` | BOOTH · 挥手 (Sachi) | gesture | 7.458 | 6412084 | `SachiVRMA1/capture_vrma/CC0animationwave03.vrma` | `f707a4e24ac5a5218bbdb4947a084e34ee84f1f1dbfd858644f41fa6ff814f2c` |
| `r2_641_point.vrma` | BOOTH · 指向 (Sachi) | gesture | 9.542 | 6412084 | `SachiVRMA1/capture_vrma/CC0animationpoint1.vrma` | `cd7365b620609509f523f9ed79e66e3c477c7210c662d2c47f08485a9ad256ec` |
| `r2_641_happy.vrma` | BOOTH · 开心 (Sachi) | reaction | 12.458 | 6412084 | `SachiVRMA1/capture_vrma/CC0animationhappy01.vrma` | `be12aaf0d8e34061e2e308a4aacf3f7ab9cb8d66c18b3ba84939136c5d68e87f` |
| `r2_641_idle.vrma` | BOOTH · 手作待机 (Sachi) | gesture | 7.967 | 6412084 | `SachiVRMA1/handmade_vrma/CC0_animation02idle.vrma` | `5ed6c016df035b21daaefe64751e1356387c6a33693d31366b0912ac7566ea92` |
| `r2_786_run.vrma` | BOOTH · 短跑步幅 | locomotion | 0.5 | 7861818 | `CC0-animation-retarget-vrm/CC0-run.vrma` | `eb3045b9fba8f900f0fe538fc66dae6796e4f4bec03a403c33994086dfa77fff` |
| `r2_786_slowrun.vrma` | BOOTH · 慢跑步幅 | locomotion | 0.708 | 7861818 | `CC0-animation-retarget-vrm/CC0-slowrun.vrma` | `54fff21bbbbbe6364dc812f39dd849eadb61de3888b556580143d386592d17e5` |
| `r2_786_walk.vrma` | BOOTH · 踏步走幅 | locomotion | 0.767 | 7861818 | `CC0-animation-retarget-vrm/CC0-walk.vrma` | `51c4158488a86a6bb99b978fb4d269e1798f9749bceaf0420473bae413fc3271` |

### 评审与边界

- 动态评审：U3-4b 完成剩余 114 行 / 112 唯一 SHA 双 rig 单次播放；全量 124 文件（122 唯一 SHA）双 rig 通过 120 文件（118 唯一 SHA），本 21 条均在 VRM0/VRM1 `completed/ok`（证据 `docs/plan/archive/v7/v7.71/evidence/u3-4-cc0-round2-dynamic-full.json`、`u3-4-cc0-round2-dynamic-sample.json`）。
- 未选入：其余 99 条已通过动态评审但仅保留 U3-1/U3-4 台账候选，不随包分发，未改为内置/approved。
- 未通过：6412084 的 `CC0animationidle01`（35.375s）、`CC0animationunknown5`（43.708s）、`CC0animation3airplane05`（43.708s）、`CC0animationruru01`（49.958s）超 35s directive 回执时限，不内置。
- 其他：Shapeweld 30 保持 `local-trial-only`；用户上传 `f2k_motion_pack01` 不进入内置；未修改原文件内容，若替换须同步 `ASSETS-LICENSE.md`、本表与 `builtin-booth.ts` / `builtin-booth-round2.ts` / `builtin-booth-round3.ts`。

## 三、U3-4c：缺口表 CC0 候选 7 条（v7.28，2026-12-23）

从 BOOTH 9262554 / 6412084 的 U3 候选池选取缺口表 §4 评估可内置的代表动作，原文件内容未修改（SHA-256 与 `u3-4-cc0-round2-inventory.json` 一致）；`access` 仅 `preview,story`，不进入默认待机池；来源与许可同上（9262554 長生万屋 / 6412084 sashii，均 **CC0 1.0**）。

| 内置文件 | 显示名 | 来源包 | 原相对路径 | SHA-256 | 字节 | 时长(s) |
|---|---|---|---|---|---:|---:|
| `r3_926_spin.vrma` | BOOTH · 原地转圈 | 9262554 | `立ち/Standing with arms spread wide, spinning lightly in place wi.vrma` | `eb0ab0382eec3b35dddf4f472946c03ea592af42583335f2b98a18fb482ffea4` | 200160 | 10.95 |
| `r3_926_jump-clap.vrma` | BOOTH · 蹦跳拍手 | 9262554 | `立ち/Standing, clap happily and make a small jump in place..vrma` | `b27384f3d8bf55ebc901a3b6c15cc6895ebf70da5619a65f187910d0f4bee94e` | 260996 | 10.95 |
| `r3_926_shy-scratch.vrma` | BOOTH · 挠头害羞 | 9262554 | `立ち/Standing, smile shyly and scratch the back of the head with .vrma` | `ecb8c6ebbe2a20db3bb058ffaac7e331b43c57825127bfa1f75b96ded7b9c59c` | 200160 | 10.95 |
| `r3_926_wave-both.vrma` | BOOTH · 双手挥手 | 9262554 | `立ち/Standing close, gently waving with both hands and smiling wa.vrma` | `05bb45197b82aa01b5d0bc4a8345cb04b5f7abbe316470573ffe783e2abe1b55` | 200160 | 10.95 |
| `r3_926_look-around.vrma` | BOOTH · 张望寻找 | 9262554 | `待機/Standing, look around from side to side as if searching, the.vrma` | `d74dc586c113efc1844c8299621fa33123c8f51eb5afb9134ed6fb07e9cf7cc8` | 296508 | 16.95 |
| `r3_641_airplane01.vrma` | BOOTH · 飞机手势 1 | 6412084 | `SachiVRMA1/capture_vrma/CC0animation3airplane01.vrma` | `5068042ca5b5f8d0bca0d2d3511d58612c3e4900bf53b577faf6c41cdee6f757` | 309480 | 10.375 |
| `r3_641_airplane02.vrma` | BOOTH · 飞机手势 2 | 6412084 | `SachiVRMA1/capture_vrma/CC0animation3airplane02.vrma` | `6a8dd04f6a0b4f071d881df1fce68e116dc4c5c1d651f5a5585a91cfa4037ccd` | 235656 | 7.458 |

- 评审：均来自 U3-4b 全量动态评审中 VRM0/VRM1 `completed/ok` 的候选；`inspect-vrma` 通过。真机长跑与人工多视角评审待补。
- 目录记录：`apps/web/src/features/avatar/motion/builtin-booth-round3.ts`（合并进 `BUILTIN_BOOTH_RECORDS`，29 → 36 条）。
