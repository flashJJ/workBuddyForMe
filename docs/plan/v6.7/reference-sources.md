# v6.7 参考来源与许可清单

> 用途：给桌边动作组提供**视觉与节奏参考**，不把外部资产引入仓库。
> 结论（2026-12-03）：本周期一律「只参考、不引入」；任何引入都要单独立项、逐项过许可与重定向验收。

## 1. 边界

| 做法 | 是否允许 | 说明 |
|---|---|---|
| 看参考视频/姿势库，记录关节关系与节奏 | ✅ | 写成动作卡，数值仍以三模型采样为准 |
| 截图/录屏存入 `docs/plan/v6.7/` 作为评审证据 | ✅ | 只存低分辨率截图，注明来源与许可 |
| 把 VRMA/FBX 转成我们的 L2 动作数据 | ⏸ | 需要单独 spike；先确认许可允许转换与再分发 |
| 运行时直接播放外部 VRMA | ❌ | 会打破当前纯数据动作库结构，且许可审查成本高 |
| 把外部 GLB/贴图放进 `public/` | ❌ | 沿用项目自建程序化资产，避免风格与许可风险 |

## 2. 来源表

| 来源 | 性质/许可 | 可参考内容 | 本版用法 |
|---|---|---|---|
| [VRM Animation 规范](https://vrm.dev/en/vrma/) | 官方规范 | humanoid 骨骼动画与表情动画的描述方式、重定向边界 | 确认「动作应描述骨骼旋转与表情权重」，不引入文件 |
| [BOOTH：VRM 拍摄用姿势·动画库](https://booth.pm/zh-cn/items/7615255) | 付费商品 | 20 种 VRMA 姿势与轻微呼吸/浮动 | 观察站姿与手部形态，不购买、不引入 |
| [BOOTH：便利姿势库 01/02](https://booth.pm/ja/items/8240500) | 付费商品 | 风格化站姿/坐姿 | 观察重心与肩线，不引入 |
| [BOOTH：CC0 VRoid 手部 15 种 + 着席 2 种](https://booth.pm/ja/items/2071646) | CC0（需下载时再次确认） | 手型、着席姿势 | 观察手指屈曲与着席角度；如后续引入需登记许可 |
| [BOOTH：免费坐姿待机 VRMA/FBX](https://booth.pm/ja/items/9089908) | 免费（作者条款待确认） | 坐姿待机循环、呼吸幅度 | 观察坐姿节奏；本版不引入 |
| [MoCap Online：Sitting Animations](https://mocaponline.com/collections/sitting-animations/icl) | 付费 | 办公桌前打字、后靠、伸展、椅子小动作 | 观察阶段轮换节奏（写 → 读 → 思考） |
| [MoCap-VCMotion（Kaggle）](https://www.kaggle.com/datasets/datresearch/mocap-vcmotion-dataset) | CC0 | 多视角骨骼动作（走/跑/坐/手势） | 数据集级参考；本版不引入 |
| [ACCAD Open Motion Project](https://tmhsdigital.github.io/Free-Game-Dev-Assets/category/animation/) | CC-BY 3.0 | 走跑与手势 BVH/C3D/FBX | 节奏参考；若引入必须署名 |
| [CMU Motion Capture Database](http://mocap.cs.cmu.edu/) | 免费使用 | 步态、重心、日常动作 | 节奏参考；不引入 |
| [Mixamo 许可 FAQ](https://helpx.adobe.com/in_hi/creative-cloud/faq/mixamo-faq.html) | 免费商用，但不可再分发原始动画 | 站姿/坐姿/手势 | 只作参考，不引入 |
| [VRoid 摆姿文档](https://vroid.pixiv.help/hc/en-us/articles/21044295117721-How-to-use-the-posing-feature) | 官方帮助 | 手工摆姿的关节控制顺序 | 调数值时的操作参考 |

## 3. 观察清单

参考时只记录可复现的观察点，避免「看着像」这种不可验收的描述：

1. **重心**：站立时左右脚承重比例、髋部偏移幅度、上身是否跟随。
2. **节奏**：打字/翻页/拿杯的动作周期与停顿；工作态阶段轮换的时长区间。
3. **关节关系**：肘角范围、腕部是否折、肩是否耸、头低到什么角度仍露脸。
4. **接触点**：手与桌面的高度关系、手指落点、杯子与桌面的接触。
5. **呼吸与微动**：静止时胸腔/肩的幅度，避免完全定住。

## 4. 动作卡模板

每个新增动作在实现时补一张卡（可放 `motion-cards.md`）：

```md
### motion.desk-type-loop

- 参考：<来源链接>（许可：<...>）
- 观察点：手腕几乎不动，手指小幅屈伸；肩不耸；周期约 0.35s/次
- 我们的意图：upper ≈ [..]，lower ≈ [..]，palm ≈ [..]
- 验收：三模型截图 + 肘角/腕角采样；手不穿桌、不遮脸
```

## 5. 复评条件

出现以下任一情况时，重新评估「是否引入外部资产」：

- 桌边动作组在脚本/舞台中仍明显不够用；
- 找到许可明确允许转换与再分发的 CC0 VRMA 集；
- 现有纯数据动作库无法表达某类连续动作（如长时间打字循环）。
