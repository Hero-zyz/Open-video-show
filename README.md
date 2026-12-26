# Open-video-show

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-brightgreen.svg)](package.json)

> **一份 `render(phase)`，既能实时交互播放，也能逐帧确定性导出 MP4。**
> Phase-driven interactive HTML/SVG animation studio & deterministic frame-by-frame MP4 exporter.

Open-video-show 脱胎于 [Hero-zyz/dsh-frame-animation-plugin](https://github.com/Hero-zyz/dsh-frame-animation-plugin) 的确定性逐帧流水线，并引入「相位主时钟 + 统一 Show 契约」，把**可交互的单文件动画**与**可复现的离线视频生成**合并成同一套工作流。

内置示例是一只骑自行车的鹈鹕：`examples/pelican-ride.html` 双击即可离线播放，自带播放、暂停、重新开始与调速滑块；同一份文件换个命令就能导出 MP4，预览与成片逐帧一致。

---

## 为什么是「新方案」

| 维度 | dsh-frame-animation-plugin | Open-video-show |
| --- | --- | --- |
| 时间模型 | `t = frame / totalFrames`，逐帧重写一份静态 HTML | **相位 `phase`（循环圈数）是唯一时间源**，`render(phase)` 为纯函数 |
| 实时预览 | 无，只能导出后看视频 | 单文件 HTML 直接双击预览，自带播放/暂停/重开/调速 |
| 调速连贯 | 不涉及（导出后由播放器决定） | 主时钟只改 `d(phase)/dt`，**调速不跳帧、不重头开始** |
| 导出性能 | 每帧 `setContent` 重载整个页面 | `phase` 策略下**页面只加载一次**，逐帧注入相位截图 |
| 一致性 | 预览与导出是两套代码 | **同一个 `render(phase)` 同时服务实时预览与逐帧导出** |
| 兼容性 | `renderFrame(ctx)` / `{{FRAME}}` 模板 / `ghibli` / `gradient` | 全部保留，可零改动迁移旧场景 |

一句话：原项目擅长「把画好的帧可靠地编码成视频」，Open-video-show 补上了「画帧这件事本身如何实时可控、调速无缝、所见即所得」。

---

## 工作方式

```
                    ┌──────────────────────────────┐
  单文件 Show ──────▶│  window.__OVS.render(phase)  │
  (HTML + SVG + JS)  └──────┬───────────────┬───────┘
                           │               │
            实时预览 (rAF)  │               │  离线导出 (逐帧)
            phase += dt ×   │               │  phase = frame / N × loopCycles
            BASE_RPS × speed│               │
                           ▼               ▼
                   播放/暂停/重开/调速   Playwright 单页相位注入
                   (浏览器直接打开)      → PNG 序列 (0..N-1)
                                         → 帧序硬校验 → ffmpeg → MP4
```

**为什么调速不会跳帧**：动画位置不保存在 CSS 动画时钟里，而是由 JS 主时钟持续累加 `phase`。滑块只改变每帧 `phase` 的增量，不重置 `phase` 本身；腿部关节由两节肢体逆向运动学（IK）从 `phase` 直接解出，因此任何倍率下脚都踩在脚踏上，动作连续。

**为什么导出与预览一致**：导出时禁用 rAF 和控件（`?mode=export`），由 Playwright 精确调用 `window.__OVS.renderAt(phase)`。同一个纯函数、同一个相位，输出逐帧可复现。

---

## 快速开始

需要 Node.js >= 20。

```bash
git clone https://github.com/Hero-zyz/Open-video-show.git
cd Open-video-show
npm install

# 1) 实时预览：直接用浏览器打开（无需构建、无需联网）
#    examples/pelican-ride.html

# 2) 重新生成单文件示例（改了场景后可重建）
npm run build:examples

# 3) 导出 MP4（默认使用内置鹈鹕骑车 Show）
node bin/cli.js --config examples/config.quick.json --out ./out/pelican.mp4
```

导出过程会打印阶段日志与报告：

```
[open-video-show] [INFO] ══ 阶段 1/4 参数校验与目录准备 ══
[open-video-show] [INFO] ══ 阶段 2/4 按相位生成帧图 ══
[open-video-show] [INFO] Show 来源：pelican-ride.html | 策略：单页相位注入
[open-video-show] [INFO] ══ 阶段 3/4 帧序校验 ══
[open-video-show] [INFO] 帧序 OK：0..23 连续，24/24 文件，无缺失 / 多余 / 空帧
[open-video-show] [INFO] ══ 阶段 4/4 按帧序编码 MP4 ══
[open-video-show] [INFO] ✅ 完成 总耗时 ... → ...\out\pelican.mp4
```

### 作为 DSH 插件挂载（可选）

```bash
dsh plugin --profile web add /absolute/path/to/Open-video-show
dsh --profile web   # 模型可调用 generate_open_video_show
```

卸载：`dsh plugin --profile web remove open-video-show`。宿主耦合集中在 `index.js` 与 `src/dsh-adapter.js`，核心流水线完全不依赖 DSH。

---

## Show 契约：写自己的动画

任何一份 HTML/SVG，只要提供一个纯函数 `render(phase)` 并注册到 `window.__OVS`，就能立刻获得实时控件 + MP4 导出能力：

```html
<svg id="scene" viewBox="0 0 900 520"> ... </svg>
<script>
window.__OVS = {
  title: '我的动画',
  viewBox: '0 0 900 520',
  loopCycles: 1,   // 一个完整循环对应的相位圈数
  rps: 0.75,       // 1× 速度下每秒推进的圈数
  speed: 1,        // 初始预览倍率
  render(phase) {  // 纯函数：只由 phase 决定画面，不累积状态
    const turn = phase * Math.PI * 2
    document.getElementById('ball').setAttribute('cx', 450 + Math.sin(turn) * 180)
  },
}
</script>
<script>/* 内联 src/show-runtime.js 即可获得播放/暂停/重开/调速控件 */</script>
```

`src/show-runtime.js` 零依赖、可直接内联；它自动注入控件面板，并在 `?mode=export` 下隐藏控件、暴露 `window.__OVS.renderAt(phase)`。`examples/pelican-stage.html` + `examples/pelican-scene.js` + `scripts/build-examples.mjs` 演示了如何打包成单文件。

### 兼容旧场景

不写 `window.__OVS` 也能用，导出器会自动降级为 `document` 策略：

- `--scene-module <file>`：`export function renderFrame(ctx)`，其中 `ctx` 新增 `phase` 与 `loopCycles`
- `--html-template <file>`：支持 `{{FRAME}}`、`{{T}}`、`{{PHASE}}`、`{{VARS.key}}` 等占位符
- `--scene ghibli` / `gradient`：内置基准场景（移植自 dsh-frame-animation-plugin）

---

## 参数

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `outputPath` | string | **必填** | MP4 输出路径，须以 `.mp4` 结尾 |
| `showPath` | string | – | 单文件 HTML Show 路径；未指定且 `scene=pelican-ride` 时使用内置鹈鹕示例 |
| `scene` | string | `pelican-ride` | `pelican-ride` / `ghibli` / `gradient` |
| `loopCycles` | number | 1 | 导出跨越的相位圈数；1 圈且场景周期时首尾无缝 |
| `speed` | number | 1 | 实时预览初始倍率 0.25–2.5；**不影响导出帧采样** |
| `exportMode` | string | `auto` | `auto` / `phase` / `document` |
| `width` / `height` | number | 640 / 360 | 每帧像素；偶数，奇数自动向下取偶并记入 `corrections` |
| `fps` | number | 24 | 帧率 1–120；时长 = `totalFrames / fps` |
| `totalFrames` | number | 48 | 总帧数 1–999999 |
| `framesDir` | string | 自动隔离 | 帧图目录；默认 `<MP4 同级>/frames/<名称>-<时间戳>`，永不清理旧文件 |
| `htmlTemplatePath` | string | – | 自定义 HTML 模板 |
| `sceneModulePath` | string | – | 自定义 JS 模块 `export renderFrame(ctx)` |
| `templateVars` | object | `{}` | 传给模板/模块的变量（注入前转义） |
| `crf` / `preset` | number / string | 20 / `medium` | x264 编码参数 |
| `settleMs` | number | 0 | 每帧额外等待毫秒 |
| `keepHtml` | boolean | false | 是否落盘每帧 HTML（document 策略） |
| `browserChannel` / `browserExecutablePath` | string | `msedge` | 浏览器探测顺序：显式路径 → channel → 系统 Edge/Chrome → Playwright Chromium |
| `ffmpegPath` | string | – | 探测顺序：显式路径 → `FFMPEG_PATH` → npm 自带二进制 → PATH |
| `runInBackground` | boolean | false | 走宿主 `ctx.jobs` 后台通道（需宿主支持） |
| `logLevel` | string | `info` | `debug` / `info` / `warn` / `error` / `silent` |

`showPath`、`sceneModulePath`、`htmlTemplatePath` 最多指定一个。

---

## 工程保证

- **帧序硬校验**：编码前逐个确认 `0..N-1` 存在、非空、连续且无多余帧，防止静默错序；`ffmpeg` 再以 `-frames:v` 二次封顶。
- **不删用户文件**：帧目录默认按时间戳隔离，显式复用时只告警不清理。
- **可取消**：CLI `SIGINT` / DSH `exec.signal` 会终止渲染与 ffmpeg 子进程。
- **稳定错误码**：`ERR_CONFIG` / `ERR_ABORTED` / `ERR_BROWSER` / `ERR_RENDER` / `ERR_FRAME_SEQUENCE` / `ERR_SCENE` / `ERR_SHOW_CONTRACT` / `ERR_FFMPEG` / `ERR_IO` / `ERR_DSH_ADAPTER`。
- **离线友好**：内置浏览器复用与 npm 自带 ffmpeg 二进制，规避 GitHub Release 直连不稳定；Show 单文件本身零外部依赖。

## 目录结构

```
Open-video-show/
├── index.js                  # DSH 插件入口
├── cordis.patch.yml          # DSH bundle 配置层
├── bin/cli.js                # 独立 CLI
├── src/
│   ├── show-runtime.js       # ★ 零依赖浏览器相位运行时（可内联到任意单文件）
│   ├── show.js               # Show 契约解析 + 内置场景 + 模板渲染
│   ├── config.js             # 参数表 + 校验 + 归一化
│   ├── pipeline.js           # 4 阶段编排（与宿主无关）
│   ├── renderer.js           # Playwright 单页相位注入 / 逐帧文档双策略
│   ├── frame-writer.js       # 目录准备 + 帧序硬校验 + report
│   ├── encoder.js            # ffmpeg 探测 + 编码
│   ├── dsh-adapter.js        # DSH 宿主适配层
│   ├── logger.js / errors.js
├── examples/
│   ├── pelican-ride.html     # ★ 完整单文件 Show（双击离线播放 + 导出源）
│   ├── pelican-stage.html    # 舞台模板
│   ├── pelican-scene.js      # 鹈鹕 render(phase) 纯函数
│   ├── config.quick.json / config.hd.json
├── scripts/build-examples.mjs
└── test/smoke.mjs
```

## 致谢与许可

- 确定性逐帧流水线、帧序硬校验与 DSH 适配层继承自 [dsh-frame-animation-plugin](https://github.com/Hero-zyz/dsh-frame-animation-plugin)（MIT），并保留 `ghibli` / `gradient` 场景与模板兼容。
- 渲染依赖 [Playwright](https://playwright.dev/)，编码依赖 [@ffmpeg-installer/ffmpeg](https://www.npmjs.com/package/@ffmpeg-installer/ffmpeg)。
- 本项目采用 [MIT](LICENSE) 许可。
