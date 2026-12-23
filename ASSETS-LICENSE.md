# 素材许可 / Asset License

## 代码

WorkBuddyForMe 源代码采用 **PolyForm Noncommercial License 1.0.0**（见根 `LICENSE`），仅限非商业用途，不提供任何担保。

## 内置角色 VRM（鲸鱼娘-雪团 / 运动健将-冉卡露丽 / 兔耳娘-菲比）

- 文件：
  - `apps/web/public/vrm/models/xuetuan.vrm`（鲸鱼娘-雪团）
  - `apps/web/public/vrm/models/rankaluli.vrm`（运动健将-冉卡露丽）
  - `apps/web/public/vrm/models/feibi.vrm`（兔耳娘-菲比）
- 作者：WorkBuddyForMe / flashJJ
- 随项目分发许可：三个内置模型统一采用 **CC BY-NC-SA 4.0**（<https://creativecommons.org/licenses/by-nc-sa/4.0/>）
- 允许：署名、非商业使用、复制、修改与再分发；衍生作品需注明修改并以相同许可分享。
- 禁止：任何商业用途。
- 三个模型均不适用 PolyForm Noncommercial License；随包分发的 VRM 文件内嵌 meta 已统一：`licenseName` = `CC_BY_NC_SA`、`allowedUserName` = `Everyone`、`commercialUssageName` / `sexualUssageName` / `violentUssageName` = `Disallow`，`otherLicenseUrl` 与 `reference` 均指向 CC BY-NC-SA 4.0 全文。可用 `node scripts/avatar/normalize-vrm-meta.mjs --check` 复核，`--write` 写入前会备份到 `.tmp/vrm-meta-backup/`。
- 修改说明（v3.0 S6）：分发的模型经 `apps/web/scripts/optimize-vrm.mjs` 做两步体积优化：(1) morph sparse 化（POSITION 零位移改为 sparse accessor），表情数量、名称、索引与 VRM 绑定保持不变；(2) 贴图重编码为 WebP —— 无 alpha 使用的 albedo 走有损 q90，五官 cutout 走无损，法线/matcap/mask 保留原图，原本内嵌的 base64 data URI 图片转为 bufferView；材质与贴图引用关系不变。原始未压缩模型保存在本地 `apps/web/assets-src/vrm/`（不入库），可随时重新生成。
- 雪团生成链路：AI Agent 按「蓝色大肥鱼」主题生成独立形象参考图 → Neural4D 付费会员图生 3D 得到原始高模 `白娘子_鲸尾.vrm`（仅本地制作源文件，不随项目分发）→ Blender/VRM Add-on 与 `optimize-vrm.mjs` 二次制作、压缩。Neural4D 付费方案明确生成结果可用于商业用途、平台不主张版权；需保留订阅凭证、生成时间与原始文件作为权属证据。溟月图集不作为生成输入。
- 贴图换色（v6.1 L3）：三席服装 albedo 由 `apps/web/scripts/outfit-recolor.mjs` 在本地源模型上重绘——菲比（米裙→雾蓝、白上衣保冷白）、雪团（白裙→海盐浅蓝白、滚边→深海蓝）、冉卡露丽（白 T→奶油白、短裤→海军蓝）；只改颜色，不改骨骼/网格/表情/贴图尺寸，随后经 `optimize-vrm.mjs` 重打包；作者与许可声明不变。
- 说明：AI 生成内容的著作权认定因法域而异；本项目对二次制作、绑定、压缩与整合部分主张权利，分发时统一采用 CC BY-NC-SA 4.0。

## 第三方素材

Live2D 官方样本模型（Haru / Hiyori / Mark / Mao / Wanko）遵循各自 Sample Content License，声明见 `apps/web/src/features/avatar/ui/avatar-models.ts` 与设置页「关于」。

### 内置动作（BOOTH CC0）

- 文件：`apps/web/public/motions/booth/*.vrma`（共 29 条，随安装包内置，`vrma:booth-*`；`access` 仅 `preview,story`，不进入默认待机池）
- 边界：仅下列 U3-4 BOOTH 8 与 U3-4b 精选 21 条内置；Shapeweld 30 为 `local-trial-only`，不得复制进本目录/内容包/安装包；用户上传 `f2k_motion_pack01` 与其余未选入候选仅保留台账/本地试用，不随包分发，未改为内置/approved。

#### U3-4：BOOTH 8（BOOTH 5527394）

- 文件：`001_motion_pose.vrma`、`002_dogeza.vrma`、`003_humidai.vrma`、`004_hello_1.vrma`、`005_smartphone.vrma`、`006_drinkwater.vrma`、`007_gekirei.vrma`、`008_gatan.vrma`
- 来源：BOOTH 5527394「VRMA アニメーションパック」<https://booth.pm/ja/items/5527394>
- 作者：へすい/rerofumi
- 许可：**CC0 1.0 / public domain**（原始 `README.txt` L25–30 明确可任意使用、可修改、可再分发、无需署名；独立于项目代码许可）
- 评审：v7.71 U3-4 动态评审通过；详见 `apps/web/public/motions/booth/README.md` 与 `docs/plan/archive/v7/v7.71/evidence/u3-4-booth8-dynamic.json`

#### U3-4b：BOOTH CC0 追加精选 21 条（2026-12-18 用户确认）

- 文件（原文件内容未修改，SHA-256 与合并台账一致）：
  - BOOTH 9262554（14）：`r2_926_explain.vrma`、`r2_926_shy.vrma`、`r2_926_bow.vrma`、`r2_926_wave.vrma`、`r2_926_clap.vrma`、`r2_926_heart.vrma`、`r2_926_surprise.vrma`、`r2_926_cheer.vrma`、`r2_926_sit_nod.vrma`、`r2_926_sit_smile.vrma`、`r2_926_dance_soft.vrma`、`r2_926_dance_upbeat.vrma`、`r2_926_walk.vrma`、`r2_926_run.vrma`
  - BOOTH 6412084（4）：`r2_641_wave.vrma`、`r2_641_point.vrma`、`r2_641_happy.vrma`、`r2_641_idle.vrma`
  - BOOTH 7861818（3）：`r2_786_run.vrma`、`r2_786_slowrun.vrma`、`r2_786_walk.vrma`
- 来源 / 作者 / 许可（三包均 **CC0 1.0**，明确可商用、修改、再分发、无需署名；独立于项目代码许可）：
  - BOOTH 9262554「【無料：CC0】VRMA（VRM用モーションファイル77個詰合せ）」<https://booth.pm/ja/items/9262554>，作者 長生万屋（ながいきよろずや）；商品页：「CC0で個人・法人問わず商用フリー」
  - BOOTH 6412084「[CC0]Sachi VRMA 1」<https://booth.pm/ja/items/6412084>，作者 sashii；商品页 + `README.txt` 声明 CC0（作者自述品质较低）
  - BOOTH 7861818「[CC0]retargetingしたVRMアニメーション」<https://booth.pm/ja/items/7861818>，作者 sashii；商品页 + `README_ja.txt` 沿用原 CC0（itch.io Josie 源页确认 CC0）
- 评审：U3-4b 全量动态评审 124 文件（122 唯一 SHA）双 rig 通过 120 文件（118 唯一 SHA），本 21 条均 VRM0/VRM1 `completed/ok`；详见 `apps/web/public/motions/booth/README.md`、`docs/plan/archive/v7/v7.71/evidence/u3-4-cc0-round2-dynamic-full.json` 与 `docs/plan/archive/v7/v7.71/evidence/u3-4-cc0-round2-dynamic-sample.json`
- 排除：6412084 的 `CC0animationidle01`、`CC0animationunknown5`、`CC0animation3airplane05`、`CC0animationruru01` 4 条 >35s 片段因 35s directive 回执超时未通过，不入内置；其余 99 条动态通过但未选入本内置子集，仅保留 U3-1/U3-4 台账候选，不随包分发。

#### U3-4c：缺口表 CC0 候选 7 条（v7.28，2026-12-23）

- 文件：`r3_926_spin.vrma`、`r3_926_jump-clap.vrma`、`r3_926_shy-scratch.vrma`、`r3_926_wave-both.vrma`、`r3_926_look-around.vrma`、`r3_641_airplane01.vrma`、`r3_641_airplane02.vrma`
- 来源 / 作者 / 许可：BOOTH 9262554（長生万屋）与 6412084（sashii），均 **CC0 1.0**（同上）；原文件内容未修改，SHA-256 见 `apps/web/public/motions/booth/README.md`
- 用途：`access` 仅 `preview,story`，不进入默认待机池；`inspect-vrma` 通过，真机长跑与人工多视角评审待补

### 内置动作（自创 CC0-1.0）

- 文件：`apps/web/public/motions/original/*.vrma`（10 条，随安装包内置，`vrma:self.*`；`access` 仅 `preview,story`，不进入默认待机池）
- 来源：WorkBuddyForMe 自创（关键帧手写/程序化生成，origin `self-authored`），无第三方动作数据
- 作者：WorkBuddyForMe
- 许可：**CC0-1.0**（可随项目与安装包分发；独立于项目代码许可）
- 文件与源：`self.gesture.beckon.vrma`（`scripts/motion/sources/gesture/beckon.json`）、`self.gesture.please.vrma`（`please.json`）、`self.gesture.stop-no.vrma`（`stop-no.json`）、`self.emotion.dejected.vrma`（`dejected.json`）、`self.emotion.tremble.vrma`（`tremble.json`）、`self.gesture.ok.vrma`（`ok.json`）、`self.gesture.count-fingers.vrma`（`count-fingers.json`）、`self.emotion.nuzzle.vrma`（`nuzzle.json`）、`self.posture.sit-down.vrma`（`sit-down.json`）、`self.posture.stand-up.vrma`（`stand-up.json`）
- 校验与评审：SHA-256/字节/时长见 `apps/web/public/motions/original/README.md`；已通过 `inspect-vrma`、双 rig `analyze-vrma-joints`（errors=0/warnings=0、语义与 expectations 全 met）与仓库内工作台预览；隔离 Electron 真机长跑与人工多视角评审待补

### CMU 动捕片段

- 文件：`apps/web/public/motions/cmu/*.vrma`（idle / stand / stretch / walk 四条，各 3 秒）
- 来源：CMU Graphics Lab Motion Capture Database（<http://mocap.cs.cmu.edu/>），数据库声明 **free for all uses**
- 致谢：*This data was created with the support of NSF EIA-0196217.*
- 加工：经 `scripts/motion/bvh-to-vrma.mjs` 转换（30fps 取段、静息对齐、锁朝向、脚底贴地），仅保留骨骼旋转，不含原始 BVH
- 说明：仅作为动作素材归档，不自动进入运行时动作池；详见 `apps/web/public/motions/cmu/README.md`

### 剧场背景（S3）

- 实现：`apps/web/src/features/stage/theater/theater-backdrop.tsx`
- 来源：项目自建，纯 CSS 渐变绘制后墙暖光、聚光灯、地面光池、木地板、侧幕/檐幕与暗角
- 素材：不含任何外部图片、纹理或音频文件，不引入第三方许可

### 剧场音乐与音效（M4）

- 实现：`theater/theater-bgm.ts`（背景乐）与 `theater/theater-sfx.ts`（幕布/换句提示音）
- 背景乐：复用「应用背景音乐」中的 4 首 CC0 曲目，按剧集类型标签或幕配置切换；说话时 duck 到 35%，换幕淡出旧曲再淡入新曲——`warm` → `theme-warm.mp3`，`playful` → `theme-playful.mp3`，`tense` → `theme-tense.mp3`，`melancholy` → `theme-melancholy.mp3`
- 音效：项目用 WebAudio 振荡器与噪声程序化合成，**不包含任何第三方音频文件**
- 后续替换或新增外部素材的规则（若使用 CC0/免版税曲目或豆包生成素材）：
  - 文件统一放 `apps/web/public/audio/theater/`，按 `<mood>-<variant>.mp3/ogg` 命名，并在本清单逐条登记来源、许可、署名要求与获取日期
  - Pixabay Music 采用 Pixabay License，允许商用且通常无需署名，但禁止把音乐作为独立素材再分发；需逐曲确认页面许可
  - Free Music Archive 逐曲许可不同（CC BY / BY-NC / CC0 等），必须逐首核对，不能只看站点总声明
  - Musopen 需同时确认「作曲」与「演奏录音」都处于公共领域或可用 CC 许可
  - 豆包 App 生成内容：仅限个人学习娱乐，无商用与再分发授权，不可作为发布版素材；火山引擎方舟 API 是另一套条款，需单独核对并保存记录
  - 任何外部音频都不得改变项目「非商业」代码许可的边界；含 NC 限制的曲目只允许在非商业发行中使用

### 应用背景音乐（v3.0 音乐模块）

- 实现：`apps/web/src/features/music/`（全局播放器、主题曲轮播、导入曲库、氛围清单）
- 来源：**OpenGameArt.org**，11 首内置曲目全部为 **CC0 1.0**（公共领域贡献）；允许商用、修改与再分发，无需署名。
- 与代码 / 角色模型许可的关系：背景音乐独立授权，**不适用** PolyForm Noncommercial License 与 CC BY-NC-SA 4.0；CC0 曲目可随项目与安装包分发，不改变代码与角色的非商业限制。
- 已接入文件（`apps/web/public/audio/music/`）：

| 文件 | 曲目 | 作者 | 时长 | 用途 |
|---|---|---|---|---|
| `theme-song-1.mp3` | The Field of Dreams | pauliuw | 1:25 | 主题曲轮播 |
| `theme-song-2.mp3` | Determination | artisticdude | 3:40 | 主题曲轮播 |
| `theme-song-3.mp3` | Tower Defense Theme | DST | 3:19 | 主题曲轮播 |
| `theme-warm.mp3` | A New Town | The Cynic Project (cynicmusic) | 1:02 | 温暖日常 |
| `theme-warm-romance.mp3` | A Secret to Tell You | Deeppixel | 0:51 | 温暖浪漫 |
| `theme-calm.mp3` | Meadow Thoughts | Ecrivain | 2:30 | 深夜安静 |
| `theme-playful.mp3` | Magic Town | controllerhead | 0:56 | 轻快俏皮 |
| `theme-playful-burst.mp3` | Adventure Time | Scribe | 1:26 | 轻快活力 |
| `theme-melancholy.mp3` | At the End of Hope | Emma_MA | 3:03 | 忧郁抒情 |
| `theme-tense.mp3` | Unsolved Investigation | isaiah658 | 0:48 | 悬疑紧张 |
| `theme-focus.mp3` | Lifewave 2k | The Cynic Project (cynicmusic) | 3:07 | 专注工作 |

- 来源页（逐曲）：
  - `theme-song-1`：<https://opengameart.org/content/the-field-of-dreams>
  - `theme-song-2`：<https://opengameart.org/content/determination>
  - `theme-song-3`：<https://opengameart.org/content/tower-defense-theme>
  - `theme-warm`：<https://opengameart.org/content/a-new-town-rpg-theme>
  - `theme-warm-romance`：<https://opengameart.org/content/a-secret-to-tell-you-mp3>
  - `theme-calm`：<https://opengameart.org/content/meadow-thoughts>
  - `theme-playful`：<https://opengameart.org/content/magic-town>
  - `theme-playful-burst`：<https://opengameart.org/content/adventure-time>
  - `theme-melancholy`：<https://opengameart.org/content/at-the-end-of-hope>
  - `theme-tense`：<https://opengameart.org/content/unsolved-investigation>
  - `theme-focus`：<https://opengameart.org/content/calm-ambient-3-lifewave-2k>
- 处理方式：原始 MP3 / OGG / WAV 统一转 MP3 192kbps 44.1kHz 立体声，并做 -16 LUFS 响度归一；11 首合计约 30.4MB。
- 旧批次说明：此前的 9 首豆包 App 生成曲目已从 `public/audio/music/` 替换，仅在本机 `.tmp/personal-music/` 留档（`.tmp/` 已被忽略），不随仓库或安装包分发；如另行使用，仍受“个人学习娱乐、不可商用与再分发”限制。
- 导入歌曲保存在本机 IndexedDB，不上传服务器；删除歌曲时只移除本地记录。
- 后续替换 / 导入约定：只接受可分发许可（CC0、CC BY、付费商用授权等），逐曲登记来源 URL、作者、协议与获取日期；不要使用豆包 App 输出作为发布素材。
- 若使用 Pixabay / Free Music Archive / Musopen 素材：逐曲核对许可（Pixabay License 允许商用但禁止独立再分发；FMA 逐曲许可不同；Musopen 需同时确认作曲与录音权利）。

### 道具 GLB（S2）

- 文件：`apps/web/public/props/teacup.glb`、`bowl.glb`、`book.glb`、`table.glb`、`phone.glb`、`flower.glb`、`cushion.glb`、`lamp.glb`、`pen.glb`、`guitar.glb`、`stool.glb`、`microphone.glb`、`desk.glb`、`laptop.glb`、`papers.glb`、`mug.glb`、`bottle.glb`、`umbrella.glb`、`fan.glb`、`notebook.glb`、`letter.glb`、`chair.glb`、`sofa.glb`、`bookshelf.glb`、`whiteboard.glb`、`plant.glb`、`rug.glb`、`projector-screen.glb`
- 来源：项目自建，由 `scripts/avatar/generate-props.mjs` 用 three.js 几何程序化生成
- 许可：**CC0-1.0**（公共领域贡献，无需署名）；不适用项目的 PolyForm Noncommercial License
- 规格：低模纯色、Y 轴向上、单位米；手持道具原点在握持中心或底部（`alongY` 调整握点），场景道具原点在底部中心（桌类 `topY` 记录台面高度）；单文件 4–80 KB，v6.10 新增 13 件合计约 322 KB
- 替换：外部 CC0 GLB 可直接覆盖同名文件；若改 id/路径/原点/尺度，同步更新 `apps/web/src/features/avatar/vrm/props/prop-registry.ts` 与本清单

### 内容包（可外部安装）

- 随仓库分发的模型 / 道具 / 音乐以资产目录为唯一事实，由 `scripts/assets/check-licenses.mjs` 在 `pnpm check:assets` 中逐文件核对是否已在本清单登记；新增资产未登记会让门禁失败。
- 用户安装的舞台内容包（`prop-pack`）可在同一 payload 目录可选携带 `scene-sets.json` 与 `guests.json`：道具逐条声明 `license`（仅 `CC0-1.0` / `CC-BY-4.0`），客串角色卡只能引用已随应用分发的形象 id；包内第三方资源由安装者自行保留授权凭证，不进入本清单。
