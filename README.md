# JSON Viewer（logcat / JSON 查看器）

一个极简、高性能的桌面 JSON 查看工具。直接把 Android logcat 或 JSON 粘进来，它会自动去掉时间、tag、进程等日志前缀，把被 logcat 截断的 JSON 拼回完整内容，并以表格 / 树视图展示。

- 桌面平台：macOS（Apple Silicon + Intel 通用）、Windows（x64）
- 技术栈：Tauri 2 外壳（系统 WebView）+ 零运行时依赖的纯原生 JavaScript 前端
- 体积：macOS universal 安装包约 3 MB，Windows NSIS 安装包约 1.1 MB

## 下载安装

前往本仓库的 [Releases](../../releases) 页面下载最新版本：

| 平台 | 产物 | 说明 |
| --- | --- | --- |
| macOS | `JSON.Viewer_<version>_universal.dmg` | Apple Silicon / Intel 通用，打开后把 App 拖入 Applications |
| Windows | `JSON.Viewer_<version>_x64-setup.exe` | NSIS 安装包，Win10/11 一般已自带 WebView2 运行时 |

> 构建产物未做代码签名 / 公证。macOS 首次打开如被 Gatekeeper 拦截，请在「系统设置 → 隐私与安全性」中允许，或执行：
> `xattr -dr com.apple.quarantine "/Applications/JSON Viewer.app"`
> Windows 如出现 SmartScreen 提示，选择「更多信息 → 仍要运行」。

## 功能

- **logcat 还原**
  - 识别常见日志行前缀，按「同一条日志」归组后，把被截断的分片无分隔拼回完整 JSON；
  - 切在 key、URL、转义符、字符串内空格中间都能正确还原；
  - 混入的其他 tag / 其他时间日志会被剔除，不会污染 JSON；
  - 粘贴内容首行丢失前缀、消息内换行、纯 JSON 粘贴都能处理。
- **整份展示，不拆成零散对象**
  - 一次粘贴永远只呈现一份数据；
  - 如果只粘贴了数组中间的一段对象流（如 `{...},{...},{...}`），会保留完整对象并合并成一个数组统一展示（元信息显示「合并自 N 段」），不会出现需要逐个切换的候选标签页；
  - 外层 JSON 本身语法损坏时直接提示错误，不会把内部的完整子对象拆成一堆对象。
- **表格视图（对象数组）**
  - 自动识别 `data.items` 这类对象数组（或根数组），以虚拟滚动表格展示所有记录；
  - 列顺序优先 `name` / `title` / `id` / `price` / `count` / `type` / `code` / `desc` 等识别字段，其余按原始顺序；
  - 在存在较大对象数组时默认直接进入表格；双击某一行切回树视图并定位到该对象。
- **折叠对象带识别预览**
  - 树上折叠的对象直接显示 `{name: "示例项目A", id: 101, price: 28, …}` 这样的一行摘要，不用逐个展开猜内容；
  - 展开的容器会在子节点末尾显示对应的收尾括号 `}` / `]`，点击收尾行可折叠该容器。
- **高性能**
  - 懒加载节点 + 虚拟滚动，只渲染可见行；
  - 10 MB 日志（2 万条记录）实测解析 + 首屏渲染约 90 ms（Apple Silicon / Chromium 内核实测）。
- **搜索**
  - 搜索 key 和值（含未展开节点），自动展开命中路径并高亮；
  - `Enter` / `Shift+Enter` 上下跳转；在表格视图搜索会自动切到树视图定位。
- **原文视图与复制**
  - 树视图 / 表格 / 清理后的原文一键切换；
  - 复制格式化 JSON、节点 JSON、键名、值、路径（树视图右键菜单）。
- **历史记录**
  - 保留最近 10 条成功解析的记录，仅存内存，关闭软件即清空；不落盘、不使用 localStorage；
  - 相同内容自动去重，可在粘贴页列表或顶栏「历史」弹层中重新打开 / 删除。
- **文件与拖放**
  - 可打开或拖入 `.log` / `.txt` / `.json` / `.jsonl` 文件（上限 50 MB）。
- **单层顶栏（融入系统标题栏）**
  - macOS：`titleBarStyle: Overlay` + `hiddenTitle`，系统原生红黄绿按钮叠在顶栏左上角（顶栏左侧预留空间并垂直居中），顶栏空白区域可拖动窗口；
  - Windows：无边框窗口 + 顶栏右上角自定义最小化 / 最大化还原 / 关闭按钮，顶栏空白区域可拖动；
  - 仅在 Tauri 桌面端启用，`pnpm web` 浏览器预览保持原样。
- **纯本地运行**：不联网上传任何数据；仓库及测试数据均为中性示例，不包含真实业务信息。

## 内置的 logcat 规则

见 `web/core/rules.js`：

| id | 示例 |
| --- | --- |
| `studio-columns` | `14:11:10.309 DemoTag  com.example.demo       I  {"code":12000,...` |
| `threadtime` | `11-20 14:11:10.309  1234  5678 I DemoTag: {"code":12000,...` |
| `threadtime-year` | `2024-11-20 14:11:10.309  1234  5678 I DemoTag: {"code":12000,...` |
| `studio-export` | `2024-11-20 14:11:10.309  1234-5678/com.example.demo I/DemoTag: {"code":12000,...` |
| `brief` | `I/DemoTag( 1234): {"code":12000,...` |

### 后续补充规则

在 `web/core/rules.js` 的 `BUILTIN_RULES` 里加一项即可，不需要动其他代码：

```js
{
  id: 'my-format',
  name: '我的日志格式',
  // 1. 必须从行首匹配（^）；
  // 2. 用命名分组提取元信息（time / date / tag / level / pid / process…，名称随意），
  //    除 ws 外的所有命名分组都会参与「是否属于同一条日志」的判断；
  // 3. 末尾必须有 (?<ws>[ \t]*) 吃掉「正文之前的分隔空白」，剩余整行内容就是 JSON 分片。
  re: /^(?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+\[(?<tag>[^\]]+)\](?<ws>[ \t]*)/,
}
```

注意：
- 正则不要加 `g` / `y` 标志；
- 规则按数组顺序匹配，较具体的写在前面；
- 同一条消息的不同分片必须具有相同的 time / tag / pid / level（否则会被分到不同组）；
- 在 `tests/core.test.js` 里补一条用例，`pnpm test` 验证。

## 开发与构建

环境要求：Node 20+、pnpm、Rust stable（`rustup` 安装）。macOS 需要 Xcode Command Line Tools；Windows 需要 MSVC Build Tools 与 WebView2 Runtime（Win10/11 一般自带）。

```bash
pnpm install
pnpm test        # 核心解析 / 树 / 表格 / 搜索单元测试（Node 内置 test runner）
pnpm web         # 不启动桌面壳，浏览器打开 http://127.0.0.1:4173 预览（与桌面端同一套前端）
pnpm dev         # Tauri 开发模式
pnpm build       # 本地平台打包，产物在 src-tauri/target/release/bundle/
pnpm build:mac   # macOS universal（需先 rustup target add aarch64-apple-darwin x86_64-apple-darwin）
pnpm build:win   # Windows NSIS 安装包（在 Windows 上执行）
```

> 依赖下载：仓库默认使用官方 crates.io。如果在国内首次构建很慢，可自行在 `src-tauri/.cargo/config.toml` 配置 crates.io 镜像（该文件已加入 `.gitignore`，不会被提交）。

### CI 自动发布 Release

`.github/workflows/build.yml` 会在以下情况自动构建 **macOS（universal）** 与 **Windows（NSIS）** 安装包，并发布到 GitHub Releases：

- 推送 `v*` tag（如 `git tag v0.1.0 && git push origin v0.1.0`）；
- 或在 Actions 页面手动触发 `release` workflow 并填写 tag。

## 目录结构

```
web/                       前端（无框架、无运行时依赖，可直接静态托管）
  index.html
  style.css
  app.js                   界面与交互：粘贴、树/表格虚拟滚动、搜索、历史、右键菜单、拖放、桌面标题栏适配
  core/
    rules.js               logcat 前缀规则（补充规则改这里）
    logcat.js              去前缀、按日志归组、无分隔拼回分片
    json.js                提取 JSON（括号配对 + 转义状态机）、多段合并为单一文档、解析入口
    tree.js                懒加载树模型（展开/折叠/展开到路径/路径文本/收尾括号行）+ 折叠对象识别预览
    table.js               对象数组表格模型（定位数组、列优先级与列宽估算、单元格展示）
    search.js              全量 key / 值搜索
tests/                     node --test 单元测试（全部使用中性示例数据）
scripts/serve.js           本地静态服务器（pnpm web）
src-tauri/                 Tauri 2 外壳（只有窗口与配置，无自定义 Rust 业务代码）
  tauri.conf.json          通用配置
  tauri.macos.conf.json    macOS：Overlay 标题栏、隐藏标题、红绿灯位置
  tauri.windows.conf.json  Windows：无边框窗口 + 阴影（配合前端自定义窗口按钮）
  capabilities/default.json 窗口拖动 / 最小化 / 最大化还原 / 关闭权限
  icons/                   应用图标（由 assets/icon.svg 生成）
assets/icon.svg            应用图标源文件（pnpm tauri icon assets/icon.svg 重新生成）
.github/workflows/         macOS / Windows 打包并发布 Release 的 CI
LICENSE                    MIT 开源协议
```

## 解析流程简述

1. `cleanLogcat()` 逐行匹配前缀规则，按「规则 id + 全部命名分组」归组；同一组的分片直接拼接（不插入换行/空格），并按组内分隔空白的最小长度归还正文中恰好以空格开头的字符。
2. `extractJsonFromText()` 用括号配对 + 字符串/转义状态机定位完整 JSON 值并 `JSON.parse` 校验；语法非法的括号块整体跳过，不向内挖掘嵌套对象。
3. `parseInput()` 把提取出的多段顶层 JSON 合并为单一文档（数组），交给前端渲染。
4. 前端用懒加载树模型 + 虚拟滚动展示树视图；对对象数组额外构建表格模型（列优先级 + 列宽估算），同样虚拟滚动；搜索走全量遍历并自动展开命中路径。

## 已知边界

- 暂不识别转义后放在字符串里的 JSON（例如日志里打印 `"{\"a\":1}"`）。
- 只粘贴了被截断日志的一部分时不会猜测补全，会明确报「括号未闭合」或 JSON 语法错误。
- 如果粘贴的是一段没有最外层包装的对象流（或开头 / 结尾被截掉一部分的数组片段），会保留其中的完整对象并合并成一个数组展示，残缺的首尾片段会被忽略；元信息会提示「合并自 N 段」。
- JSON 根必须是对象 `{...}` 或数组 `[...]`。
- 历史记录只放内存，关闭应用即清空；`pnpm web` 预览每次刷新页面也会清空。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 pigskin。
