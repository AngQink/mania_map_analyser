# mania-map-analyser

可以直接在 Node.js 里导入谱面进行分析，并且同时支持：

- osu!mania 的 `.osu` 谱面
- Malody 的 `.mc` 谱面（JSON）
- Malody 的 `.mcz` 谱面（压缩包）

## 环境要求

- Node.js >= 18

无需安装 npm 依赖，核心模块直接以 ESM 运行。

## 图形界面（推荐）

Windows 下双击 `start.bat`，或执行：

```powershell
.\start.ps1
```

服务启动后会自动打开浏览器窗口，在页面里拖入 `.osu` / `.mc` / `.mcz` 谱面即可分析。也可以手动访问：

```text
http://localhost:4600
```

也可以用 npm script 启动：

```powershell
npm start
```

界面支持：

- 拖入单个谱面（`.osu` / `.mc`）
- 拖入整个谱面文件夹（自动识别曲绘作为背景）
- 点击“选择文件夹”按钮，直接选择谱面所在的文件夹，自动读取曲绘
- 直接粘贴谱面文件路径或文件夹路径（如 `D:\osu!\Songs\12345 Artist - Song\hard.osu`），工具会解析曲绘引用并定位同目录图片
- 拖入谱包（`.osz` / `.mcz`），自动分析包内全部谱面，并可在列表中切换查看
- 选择难度算法、覆盖 OD、速度倍率、IN/HO 转换
- 勾选 Etterna MSD、Interlude 星级、Rework PP 和 LN 含量分析
- 曲绘自动作为页面背景，并随所选谱面同步切换

单曲背景规则：

- osu 单曲：优先读取同文件夹里的背景图；若只有单个 `.osu` 文件，会通过 `BeatmapSetID` 从 osu! 官方资源站自动加载曲绘
- Malody 单曲：选择整个文件夹、拖入文件夹，或粘贴谱面路径，都能读取同目录曲绘

## 命令行方式

```powershell
node cli.js "path/to/map.osu"
node cli.js "path/to/chart.mc"
node cli.js "path/to/song.mcz"
```

只输出 JSON：

```powershell
node cli.js "path/to/map.osu" --json
```

一次分析多个谱面：

```powershell
node cli.js "map1.osu" "map2.mc" "map3.mcz"
```

## 常用选项

```text
--algo <name>        算法：Mixed / Sunny / Daniel / Azusa / Roxy / Companella
                     （默认 Mixed）
--od <value|HR|EZ>   覆盖 Overall Difficulty，例如 --od 8、--od HR
--rate <number>      速度倍率，默认 1
--cvt <flags>        mod 转换，例如 --cvt IN、--cvt HO
--ett                额外计算 Etterna MinaCalc MSD（WASM）
--interlude          额外计算 Interlude 星级
--pp                 额外输出 Rework PP 指标
--analyze-ln         分析 LN/HB/Mix/RC 含量
--extended           启用扩展难度区间
--always-ln          总是显示 LN 难度
--etterna <version>  Etterna 版本，默认 0.72.3
--json               只输出 JSON
-h, --help           显示帮助
```

## 输出字段说明

| 字段 | 含义 |
| --- | --- |
| `keys` | 键数 |
| `star` | 归一化后的星级（Mixed/Azusa/Roxy 通常为 Sunny 口径） |
| `sunnyStar` | Sunny 原始星级 |
| `estDiff` | 估算难度标签，例如 `Reform 3 high` |
| `numericDifficulty` | 数值难度（RC 类算法） |
| `lnRatio` | LN 音符占比 |
| `modeTag` | 模式标签：RC / LN / HB / Mix / SV |
| `category` | 键型分类，例如 `Jumpstream` |
| `patternTopFiveClusters` | 前五键型簇及其数量、BPM |
| `sixKConst` | 6K 常数评级 |
| `ettResult` | Etterna MSD 各技能值（需 `--ett`） |
| `interludeStar` | Interlude 星级（需 `--interlude`） |

## 代码结构

```text
mania-map-analyser/
  cli.js                 命令行入口
  server.js              GUI 本地服务入口
  start.bat              Windows 双击启动
  start.ps1              PowerShell 启动
  package.json
  public/                图形界面
    index.html
    style.css
    app.js
  lib/
    analyze.js           谱面识别与统一分析入口
    malodyToOsu.js       Malody JSON -> osu!mania 文本转换
  js/                    从原插件提取的核心分析模块
    parser/              osu 谱面解析
    patterns/            键型分析
    estimator/           难度估算算法
    rework/              Sunny/Daniel 核心算法
    interlude/           Interlude 难度
    ett/                 Etterna MinaCalc WASM
    pipeline/            完整分析管道
```

Malody 的 `beat` 为 `[小节, 分子, 分母]`，实际拍数按 `a + b/c` 计算，再依据 BPM 时间点分段换算为毫秒，转换逻辑与 Quaver 的 Malody 解析器保持一致。
