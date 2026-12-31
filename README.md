# Gemini Desktop for Linux

中文 | [English](README.en.md)

Google 官方 Gemini 桌面应用的非官方 Linux 移植版，面向 `x86_64` 与 `aarch64`。项目以 Windows Teamfood `1.31.1` 为上游，通过 Electron 运行官方应用资源，并用 Rust 原生模块和 Go 连接器实现 Linux 桌面集成、本地 Tasks 与电脑控制。

## 界面预览

**主窗口（任务模式）**

![Gemini Desktop 主窗口任务模式](assets/screenshots/main-tasks.png)

**设置 → 任务**

![设置页面 - 任务](assets/screenshots/settings-tasks.png)

**设置 → 脚本**

![设置页面 - 脚本](assets/screenshots/settings-scripts.png)

## 安装

Arch Linux 用户可通过 AUR 安装（推荐直接使用 CI 预编译的 `-bin` 包，无需拉取上游包或本机编译）：

```bash
yay -S gemini-desktop-linux-bin   # 预编译版（推荐，拉取 GitHub Release 产物）
yay -S gemini-desktop-linux       # 源码编译版（跟踪 Release tag）
yay -S gemini-desktop-linux-git   # 开发版（跟踪最新 main 分支）
```

也可从 [GitHub Releases](https://github.com/xxnuo/gemini-desktop-linux/releases) 选择对应发行版的构建产物。Arch 包使用系统 `electron44`，其余格式自带 Electron。

| 平台 | 包格式 | 安装或运行 |
| --- | --- | --- |
| Arch Linux | `.pkg.tar.zst` | `sudo pacman -U ./gemini-desktop-linux-*.pkg.tar.zst` |
| Debian / Ubuntu | `.deb` | `sudo apt install ./gemini-desktop-linux_*.deb` |
| Fedora | `.rpm` | `sudo dnf install ./gemini-desktop-linux-*.rpm` |
| 支持 AppImage 的发行版 | `.AppImage` | `chmod +x ./Gemini-Desktop-*.AppImage` 后直接运行 |

安装后从应用菜单打开 **Gemini**，或运行 `gemini-desktop`。上游内置更新已关闭，请通过原安装渠道更新。

## 功能与入口速查

| 功能 | 入口位置 | 默认状态 |
| --- | --- | --- |
| 桌面版设置 | 左下角设置 → 桌面版设置 / 系统托盘 / `--open-settings` | 常驻可见 |
| 更新内容与功能指南 | 升级后首次打开自动弹出一次 / 设置 → 关于 / 系统托盘 | 按版本自动一次 |
| 本地 Tasks 与关联目录 | 设置 → Tasks | 按账号授权后可用 |
| Linux 电脑控制（X11 / Wayland） | 设置 → Tasks → 控制电脑（运行中 `Ctrl+Shift+Esc` 或托盘急停） | 默认关闭 |
| 内置脚本（8 个） | 设置 → 脚本 → 内置脚本（含 `wide-chat`、`export-chat`、`auto-allow-actions`、`default-tasks-mode`、`task-thinking-level`、`continue-in-new-task`、`focus-input-after-voice`、`wrap-code-blocks`） | 全部默认关闭 |
| 自定义用户脚本 | 设置 → 脚本 → 自定义脚本（`~/.config/gemini-desktop/userscripts/*.js`） | 默认关闭 |
| Mini Chat、全局快捷键与托盘行为 | 设置 → 常规（默认主窗口快捷键 `Alt+G`；关闭窗口时最小化到托盘） | `Alt+G` 与最小化到托盘默认开启 |
| 窗口捕获权限 | 设置 → 隐私 → 窗口捕获 | 按需授权 |
| 开发者工具菜单 / 本地 CDP | 设置 → 脚本 → 开发者工具 | 默认关闭 |

## 桌面功能

- 托盘菜单支持显示和隐藏窗口、重新加载 Gemini、更新内容与功能指南、打开设置、切换账号和退出（启用电脑控制时另提供急停入口）。默认按 `Alt+G` 显示或隐藏窗口，可在 **设置 → 常规** 中切换**关闭窗口时最小化到托盘**（默认开启，关闭后点击关闭按钮将直接退出应用），快捷键和桌面设置均在占满主窗口的全页设置视图中管理。
- 支持 Mini Chat、开机自启（非 FHS 环境下自动回退 `gemini-desktop`，可用 `GEMINI_DESKTOP_EXEC` 指定路径）和 `--hide` 静默启动。可用 `gemini-desktop --open-settings` 直接打开设置，或用 `--toggle` / `--toggle-minichat` 切换主窗口与 Mini Chat。文件下载在 `will-download` 中同步落盘至 `~/Downloads` 并在异常失败时发出桌面通知。
- Wayland 全局快捷键依赖桌面环境的 `xdg-desktop-portal` 后端提供 `GlobalShortcuts`。Wayland 屏幕/窗口共享支持通过持久化 ScreenCast Portal 会话在每次发送时捕获最新画面，可选依赖 `python-gobject`、`gst-plugin-pipewire`、`gst-plugins-base` 与 `gst-plugins-good`（缺少上述依赖时自动回退至 Electron `desktopCapturer`）。窗口上下文和文本输入依赖目标应用的 AT-SPI 支持。X11 可回退到剪贴板和 XTEST，回退输入会覆盖当前剪贴板内容。
- 实验性 **Speak to Window** 快捷键默认遵循 `settings.json` 中的 `speakToWindowEnabled`（也可通过 `GEMINI_ENABLE_SPEAK_TO_WINDOW=true/false` 强制覆盖），默认快捷键为 `Alt+Shift+D`。AT-SPI 会跳过非编辑焦点节点查找真实 `EditableText` 控件；Wayland 下注入失败时的剪贴板回退优先使用 `wayland-data-control`。
- **更新内容与功能指南**弹窗在升级到新版本（含 `pkgrel`）后首次启动自动弹出一次，也可随时从托盘菜单或 **设置 → 关于** 打开（通过 `GEMINI_DISABLE_WHATS_NEW` 或 `--no-whats-new` 禁用）。

## 内置与自定义脚本

在 **设置 → 脚本** 中可独立管理随包内置脚本与自定义用户脚本（仅注入 `https://gemini.google.com/`，全部默认关闭，支持 `@run-at document-start` 早期注入）：

| 内置脚本 | 文件 | 适用视图 | 说明 |
| --- | --- | --- | --- |
| 聊天界面全宽显示 | [`userscripts/wide-chat.js`](userscripts/wide-chat.js) | 主窗口 | 将聊天消息、代码块和输入框扩展为全宽 |
| 导出对话 | [`userscripts/export-chat.js`](userscripts/export-chat.js) | 主窗口 | 从右上角菜单（⋮）将当前对话导出或复制为 Markdown、JSON 或纯文本（支持公式、表格、代码块与思考过程） |
| 自动允许全部操作 | [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js) | 主窗口 / Mini Chat | 按策略自动放行操作授权确认（内置远程计算机 / 云端沙箱防误触保护），快捷开关位于输入框左下角工具栏 |
| 默认使用任务模式 | [`userscripts/default-tasks-mode.js`](userscripts/default-tasks-mode.js) | 主窗口 / Mini Chat | 新建对话时自动切换至「任务」模式，仍可随时手动切回「对话」 |
| 任务模式思考程度 | [`userscripts/task-thinking-level.js`](userscripts/task-thinking-level.js) | 主窗口 / Mini Chat | 为任务模式解锁官方原生思考程度选择（低 / 中 / 高），开关后自动刷新页面生效 |
| 带记录新开任务 | [`userscripts/continue-in-new-task.js`](userscripts/continue-in-new-task.js) | 主窗口 | 将当前完整对话打包为 Markdown 附件并恢复已关联目录，新开任务继续工作 |
| 语音结束后自动聚焦输入框 | [`userscripts/focus-input-after-voice.js`](userscripts/focus-input-after-voice.js) | 主窗口 / Mini Chat | 语音输入停止后自动聚焦消息输入框，方便直接按 Enter 发送 |
| 代码块智能自动折行 | [`userscripts/wrap-code-blocks.js`](userscripts/wrap-code-blocks.js) | 主窗口 / Mini Chat | 默认对 Markdown 与纯文本代码块自动折行，并在每个代码块右上角工具栏提供一键切换按钮 |

- **自定义用户脚本**：放置于 `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/userscripts/*.js`，总开关独立于内置脚本，支持 `fs.watch` 热重载与带行号、自动换行开关的大窗口源码查看器。
- **开发者工具与本地 CDP**：同一页面提供托盘 / 主窗口 / Mini Chat 右键「开发者工具」菜单总开关，以及仅监听 `127.0.0.1` 随机端口的本地 CDP 调试开关。
- **安全恢复**：若脚本导致页面异常或崩溃，可通过 `--safe-mode` / `--disable-userscripts` / `GEMINI_DISABLE_USERSCRIPTS=1` 安全模式、设置页与托盘「禁用全部脚本」以及内置渲染进程崩溃保护快速恢复。

## 本地 Tasks

当前已支持通过系统浏览器完成原生 OAuth 登录（包含 `drive` 作用域，认证与 Cookie 刷新经 `electron.net.fetch` 遵循系统/Chromium 代理并兼容 Google 区域 ccTLD 域名），连接器会自动复用该账号凭证；从 `1.24.6` 升级的已有账号会提示重新授权一次以补齐 Google Drive 权限。仅在未启用原生登录回退模式时，才需进入 **设置 → Tasks → 授权 Tasks** 在浏览器里完成单独授权，随后连接要交给任务访问的文件夹。连接器可自动刷新授权令牌，连接目录、搜索设置与备份失败告警设置按账号保存；退出账号时会中止并等待该账号在途会话结束，同时清理对应账号的任务目录与备份属主标记（连接器离线时也会持久化 `pendingPurge` 标记并在后续启动或定时清理中自动重试）。

- **文件与命令**支持目录浏览、查找、读写、内容替换、运行命令及查看命令状态；相邻对话轮次会保留活跃的连接器会话（网页端提前发 `turn-complete` 时按 10 分钟空闲宽限保持存活，已建连超过 5 秒的流重置时立即重连），批量只读工具调用并行执行。`view_file` / `read_file` 支持图片、PDF、Office 文档和音视频多模态附件（自动上传 Scotty 并在图片超限时自动降采样），`write_to_file` 支持通过 `DownloadUri` 下载聊天附件落盘。受支持的文件编辑会在写入前备份原文件（默认关闭，可在 **设置 → Tasks** 中开启**文件修改前备份**），任务备份在最近一次备份后保留 24 小时，可在对话中打开对应备份目录，并可在设置中控制**备份失败时提醒**；连接文件夹时会拒绝根目录 `/` 并在选择用户主目录或其上层目录时弹出确认。设置中可分别控制命令沙箱和文件访问范围，默认限制文件工具访问已连接目录。
- **电脑控制（Computer Use）**默认关闭（对应 capability `492`），基于纯 Go 实现支持 X11 与 Wayland（`wlr` / `xdg-desktop-portal` / `PipeWire`）桌面截图、鼠标/键盘操作、窗口聚焦，以及基于 AT-SPI2 / Set-of-Marks 的 `read_screen` / `read_som` / `click_element`。运行期间可通过系统托盘菜单或 `Ctrl+Shift+Esc` 紧急停止。
- **Google Drive** 支持 `download_from_drive`、`export_from_drive`（支持 `csv`/`docx`/`html`/`pdf`/`pptx`/`txt`/`xlsx` 导出）和 `upload_to_drive`（支持 28 种上传 MIME 类型与 12 种 Workspace 转换格式，单次传输上限 100 MiB，上传至共享文件夹或共享云端硬盘前需用户确认）。
- **Python** 使用 PATH 中的 `python3` 执行 `run_python`，沿用本地命令的沙箱设置。
- **本地 MCP** 基于官方 MCP Go SDK（`v1.9.0`），通过 stdio、Streamable HTTP 或 Legacy SSE 启动或连接已配置的服务，在 Tasks 中发现和调用它们的工具（支持并行初始化与列举服务并在相邻轮次间保持 MCP 客户端常驻），并将工具返回的图片、音频和资源作为多模态附件传给模型。在 `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/mcp_config.json` 中配置 `mcpServers`（也可在 **设置 → Tasks** 中开启接入 Antigravity `~/.gemini/config/mcp_config.json`）。每个服务填写 `command`（或远程 `url`/`serverUrl`，可选 `type: "sse"`），可选填写 `args`、`env`、`cwd`、`headers` 等。
- **浏览器工具**默认关闭。在 **设置 → Tasks** 中打开 **内置浏览器工具（CDP）** 后，Tasks 可通过本机 Chrome 或 Cromite 操作标签页、导航、点击、输入、获取页面快照和截图。脚本执行需另行打开 **允许 Gemini 在页面上运行脚本**。连接器会探测本机 `9222` 和 `9223` 端口，也可通过 `GEMINI_BROWSER_CDP_URL` 或 `browser.json` 中的 `cdpUrl` 指定端点。仅对可信的浏览器会话开放本机 CDP。

命令隔离使用 `bubblewrap`（兼容 Fedora/RHEL `/etc/pki`、`/etc/crypto-policies` 与 NixOS `/nix/store` 绑定、`PATH` 过滤和证书白名单），建议安装并确保系统支持所需的命名空间。`bubblewrap` 不可用时，连接器会回退到受控工作目录和精简环境变量，此时缺少命名空间隔离。

## 配置与日志

| 位置或变量 | 用途 |
| --- | --- |
| `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/` | Tasks 授权、沙箱、MCP、浏览器与用户脚本配置（含 `userscripts.json` 与 `userscripts/`），以及 `electron/` 下的应用设置与会话数据 |
| `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop/` | 已连接目录和任务数据 |
| `${XDG_STATE_HOME:-~/.local/state}/gemini-desktop/` | 应用日志 `logs/gemini.log` 和连接器日志 `connector.log` |
| `${XDG_CACHE_HOME:-~/.cache}/gemini-desktop/` | 云端技能缓存 |
| `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop-flags.conf` | 额外 Electron 参数，每行一个，`#` 开头为注释 |
| `GEMINI_ACCESS_TOKEN` | 为本地连接器提供静态 OAuth 访问令牌 |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | 配置连接器的 gRPC 代理（未显式设置时也会同步 CLI、GNOME `gsettings` 与 KDE `kioslaverc` 桌面代理配置） |
| `GEMINI_CONNECTOR_TOOL_LOG` | 调整连接器工具日志详细程度（显式 `--tool_log_detail` 优先） |
| `GEMINI_CUA_STOP_SHORTCUT` | 电脑控制运行期间的急停快捷键（默认 `Control+Shift+Escape`，设为 `none` 禁用） |
| `GEMINI_DESKTOP_EXEC` | 覆盖开机自启 `.desktop` 文件的 `Exec=` 命令路径 |
| `GEMINI_SCREEN_CAPTURE_PYTHON` / `GEMINI_SCREEN_CAPTURE_MAX_FPS` | 指定 Wayland 持久化屏幕共享使用的 Python 路径与最大帧率（默认优先 `/usr/bin/python3`、最高 5 FPS，`0` 不限） |
| `GEMINI_DISABLE_WHATS_NEW` / `--no-whats-new` | 禁用升级后自动弹出的更新内容与功能指南弹窗 |

## 开发与打包

```bash
make help
make dev DEV_ISOLATED=1
make test
```

`make dev` 准备开发构建并启动 Electron，默认使用 CDP 端口 `9224`。`DEV_ISOLATED=1` 将开发配置、数据和日志放在 `.tmp/dev/home/`。`make test` 检查 JavaScript 语法与 `release-notes.json`、运行 5 套 Node 测试（`linux-userscripts`、`linux-capture`、`linux-core`、`linux-render-throttle`、`linux-whats-new`）、Python 测试（`scripts/test_*.py`）、Go 测试并执行 `cargo check`（如需运行 Rust `a11y` 单元测试可额外执行 `cargo test --locked --manifest-path gemini-desktop-bin/Cargo.toml`）。

- `make build-arch`、`make build-deb`、`make build-rpm`、`make build-appimage` 分别构建对应格式，`make build` 构建全部格式，产物位于 `dist/`。
- `make check-upstream` 检查 Windows 与 macOS 上游渠道最新版本；`make bump` 与 `make publish` 负责版本升级与标签发布。
- 打包从 Google 的 Windows CRX3 分发包中提取 `app.asar`，校验下载并应用 Linux 补丁（当前 107 条 `ast-grep` 规则），再编译 Rust 原生模块和 Go 连接器。Arch 的构建依赖见 [`PKGBUILD`](gemini-desktop-bin/PKGBUILD)，其他格式的 CI 构建环境见 [发布工作流](.github/workflows/release.yml)。
- 主要实现位于 [`gemini-desktop-bin/`](gemini-desktop-bin/)。`prepare.cjs` 和 `linux-patches.json` 负责构建时补丁，`linux.cjs` 负责 Electron 主进程集成，`linux-capture.{cjs,py}` 负责 Wayland 持久化屏幕共享采集，`linux-auth.cjs` 负责原生浏览器 OAuth 登录与凭据管理，`linux-userscripts.cjs` 与 `linux-settings-userscripts.js` 负责内置/自定义脚本注入、开发者工具菜单与本地 CDP 调试控制（内置脚本位于 [`userscripts/`](userscripts/)），`linux-whats-new.cjs`、`release-notes.json` 与 `whats_new/` 负责应用内更新指南与三语发布说明，`native*.rs` 负责原生桌面接口，`connector/` 负责本地任务与电脑控制。

## 改动记录与上游回归验证参考

以下内容整理自 `75953f2` 以来的 Linux 移植与功能改造，用于在后续跟进上游 Windows / macOS 新版本时核对接口变化并逐项验证不发生功能或安全回归。

<details>
<summary>展开上游版本跟进验证流程与功能改动检查矩阵</summary>

> 覆盖提交范围：`75953f2..fba5fbb`（共 177 个提交；当前基线 `v1.31.1-1`）

### 上游版本跟进验证流程

1. **构建与补丁锚点校验**
   - 用 `make check-upstream` 查询 Google Omaha 提供的 Windows（`prod` / `teamfood` / `dogfood` / `dev`，各查 `x64` 和 `arm64`）与 macOS（`prod` / `teamfood` / `dogfood`，`arm64`）渠道版本，并分别与 `PKGBUILD` 的 `pkgver` 及本地 macOS 快照比较。该命令仅查询版本，发现更新后另行获取对应的 CRX3。
   - 替换上游包后，先核对 [`gemini-desktop-bin/prepare.cjs`](gemini-desktop-bin/prepare.cjs) 中 `src/main.js` 的 SHA256 预期值与 [`gemini-desktop-bin/linux-patches.json`](gemini-desktop-bin/linux-patches.json) 全部 `ast-grep` 规则（当前 107 条）的 `expectedMatches` 数量是否仍精确匹配，并排查每条 `fix` 中的压缩标识符是否漂移。
   - 运行 `make test` 验证 JS 语法（`prepare.cjs`、`linux.cjs`、`linux-capture.cjs`、`linux-auth.cjs`、`linux-userscripts.cjs`、`linux-settings-userscripts.js`、`linux-whats-new.cjs`、`whats_new/*.js`、`userscripts/*.js`）、`release-notes.json`、5 套 Node 单测（`linux-userscripts.test.cjs`、`linux-capture.test.cjs`、`linux-core.test.cjs`、`linux-render-throttle.test.cjs`、`linux-whats-new.test.cjs`）、Python 测试（`scripts/test_*.py`）、Go 连接器单测（`go test ./...`）及 Rust 原生模块（`cargo check --locked`）；另运行 `cargo test --locked --manifest-path gemini-desktop-bin/Cargo.toml` 校验 Rust `a11y` 单测。
   - 运行 `DEV_PREPARE_ONLY=1 make dev` 完成 CRX3 解包、补丁应用与 N-API 模块编译加载校验（确认 `gemini_native.node` 的 `ping()` 返回 `gemini-native-linux`）。
2. **协议与上游变更比对**
   - 对照新版 Windows / macOS 产物核对 `ClientCapability` ID（当前实际注册：核心 `379/451/467/453/491/506/524`，开关能力 `471/492/497/503/559/567/569/570`；`1.25.1` proto 枚举新增 `618` `CAPABILITY_JANUS_NETWORK_ACCESS_ALWAYS_ALLOW`，`1.28.7` proto 枚举另新增 `633/634/635/636`，上游连接器尚未上报）、`GeminiNotifyService` gRPC 路径与 protobuf 消息字段。
   - 核对上游 OAuth Client ID、Scopes（含 `https://www.googleapis.com/auth/drive`；`REQUIRED_UPSTREAM_SCOPES` 仅校验 7 个实际下发 scope，不含仅在 `/o/oauth2/auth` 请求附带、不会回写到 `tokenResp.scope` 的 `flexible-api` FST 元 scope）、`scopedCredentialExchange` 逻辑与 `argoLib` 导出契约，以及主窗口、顶栏、设置页 DOM 选择器与 `src/_locales/*/messages.json` 文案键名。
3. **隔离运行时与多格式打包回归**
   - 使用 `DEV_ISOLATED=1 make dev`（配置与状态隔离在 `.tmp/dev/home/`，默认 CDP 端口 `9224`）按下方检查矩阵逐项回归验证。
   - 分别验证 `make build-arch`、`make build-deb`、`make build-rpm`、`make build-appimage` 构建结果与安装启动是否正常。

### 功能改动与回归检查矩阵

#### 1. 上游 `1.24.6` ～ `1.28.7` 移植与仓库架构重组

- **涉及提交**：`a654d12`、`718ce7d`、`8b13a1b`、`57615b8`、`f4dd74d`、`8299672`、`849e0e4`、`a9196df`、`4aff1c3`、`a1bbb35`、`e477cfd`、`222ee45`、`8be80af`、`e4bcea6`、`f81c128`、`333e5cc`、`e0a609d`、`c1e27dd`、`4b21d06`、`1f83647`、`3f7aae6`
- **主要改动**：
  - 从 `1.21.1` 旧目录布局（`linux-desktop/`、`agy-gemini/`、`packaging/`）迁移至以 Windows Teamfood 为上游的统一 [`gemini-desktop-bin/`](gemini-desktop-bin/) 架构（`prepare.cjs` + `linux-patches.json` + `linux.cjs` + `native*.rs` + Go `connector/`），经 `1.24.6`、`1.25.1`、`1.25.4`、`1.25.5`、`1.25.6`（`c1e27dd` 对齐 teamfood 基线）、`1.26.0`、`1.27.2`、`1.27.8` 升级至 `1.28.7`（`3f7aae6`：更新 `src/main.js` SHA256、重审并同步全部 `ast-grep` 规则至 104 条及 `PKGBUILD`/`.SRCINFO`）。
  - `1.28.7` 新增窗口捕获权限独立开关、Mini Chat 加载过渡页与空闲窗口回收、Punctual 远程工具唤醒兼容，保留静默 Cookie 刷新不重载对话行为，并在 Linux 下禁用 Windows RLZ 上报。
  - 移除连接器源码符号链接，将 `PKGBUILD` 切换至 GitHub 源码源 `gemini-desktop-linux`，精简仓库跟踪目录并更新文档说明。
  - Arch 包与内置 Electron 发行包继续使用 `electron44`（`44.11.2`）。
- **回归验证项**：
  - `prepare.cjs` 能严格匹配并应用全部 107 条 `ast-grep` 补丁，无匹配漂移、漏改或残留旧版压缩标识符。
  - `gemini_native.node` 在系统 `electron44` 与内置 Electron 环境下均能正常加载，且运行 `1.28.7` 资源无兼容报错。
  - 上游内置自动更新（检查、安装、定时器、通知及 staged update：`linux-check-updates` 等规则）保持禁用且不会弹窗报错。

#### 2. 桌面窗口框架、顶栏布局、快捷键、窗口记忆与多语言本地化

- **涉及提交**：`a654d12`、`718ce7d`、`20eace9`、`66e7419`、`8bf691e`、`97cd068`、`32124b2`、`561e9f3`、`0718db6`、`e4bcea6`、`c4c126e`、`039f6ee`、`9245581`、`b4ebc50`、`2d1678b`、`f81c128`
- **主要改动**：
  - 启用 Linux 原生窗口边框（`linux-native-window-frame`）并禁用 Windows titlebar overlay 更新（`linux-disable-titlebar-overlay-update`），提高 `BaseWindow` max listeners 上限（`linux-basewindow-max-listeners`）。
  - 修复顶栏与主视图/返回栏/登录页坐标重叠，并在原生边框下精简顶栏高度与布局（`linux-topbar-*`、`linux-mainview-bounds-layout`、`linux-backbar-bounds-layout`、`linux-signin-bounds-layout`、`97cd068`）；随后移除自定义顶栏、启用自动隐藏原生菜单，并在 Preferences 菜单注入“桌面版设置”入口（`32124b2`）。
  - Wayland 全局快捷键、全屏共享与 Mini Chat 修复（`561e9f3`、`0718db6`、`c4c126e`、`039f6ee`）：在 `linux.cjs` 追加启用 `GlobalShortcutsPortalPreferredTrigger` 以支持 GNOME Wayland 注册；在 Wayland 会话下跳过基于窗口 `bounds` 的全屏快捷键抑制，避免平铺 WM 误吞快捷键与 AT-SPI 同步阻塞；新增 `--toggle`（`linux-second-instance-toggle` + `toggleMainWindow`）与 `--toggle-minichat`（`linux-second-instance-toggle` + `linux-minichat-toggle-on-launch`）；支持 Wayland 全屏共享与窗口捕获回退，修复 Mini Chat 重开时的界面卡死问题，并在非静默 Cookie 交换期间令 Mini Chat 等待认证完成、在后台 Cookie 刷新后同步刷新处于初始状态的空闲 Mini Chat 药丸视图（`linux-minichat-wait-cookie-exchange`）。
  - 持久化并恢复主窗口与 Mini Chat 位置与尺寸，覆盖 move、resize、hide 到托盘、show 与多显示器工作区越界校正（`8bf691e`）。
  - 为 Linux 自定义 Tasks、命令沙箱、全文件系统访问、CDP 浏览器工具、脚本执行与 Antigravity MCP 设置项补充 `en`/`zh_CN`/`zh_TW`/`ja`/`ko` 本地化消息并同步覆盖 `src/_locales/*/messages.json` 文案（`20eace9`、`66e7419`）；后续 `9245581` 补充了“文件修改前备份”（`fileBackups`，默认关闭）的多语言文案与设置开关 UI。
  - 跟进上游 `1.25.1`（`e4bcea6`）：`linux.cjs` `start()` 发射 `PIPE_CONNECTED` 辅助管道事件；`linux-settings-tasks-ui` 适配新版 `settings.js` 并与新增的 `#backup-alert-setting-item` / `FAILED_DRIVE_ROOT` 提示共存、在切换沙箱策略时同步更新前端缓存；上游 Speak to Window 迁移至 `S3_GRPC`（内置 `@grpc/grpc-js`）并移除 `context_collector`（`native.rs` 保留 `getForegroundAppInfo` 供 X11 全屏快捷键抑制使用）；上游 `src/_locales/*/messages.json` 新增 13 个备份与目录确认文案键（上游 `zh_CN`/`zh_TW` 暂保留英文回退文本）。
  - 桌面端设置页改为占满主窗口的全页视图（`linux-narrow-settings-layout` 扩展，保留 960px 舒适内容宽与窄屏横向滚动导航，`b4ebc50`）；系统托盘菜单新增“重新加载 Gemini”操作（`reloadMainWindow`，优先无缓存重载当前页面，离线页或未就绪时触发回退重载，`2d1678b`）。
  - 跟进上游 `1.25.4`（`f81c128`）：Speak to Window 新增 `stc_pcm_worklet.js`、错误 toast/重试、注入失败剪贴板回退、8 个 STC 本地化词条及 `ms-settings:sound`（通过 `linux.cjs` `openSettings('sound')` 映射 KDE/GNOME 声音设置）；设置页补齐 `role="tab"`/`tabpanel`/`switch` ARIA 属性、方向键导航及动态移除 Tasks 页签（同步到 `linux-settings-userscripts.js` 与 `linux-settings-tasks-ui`）；适配 Mini Chat `minichat:anchor-changed`/`anchor-subscribe`、传参重构后的状态辅助函数与 `preload.js` `gemini:account-switcher-available`。
  - 后续桌面与体验修复（`acb218b`、`98ca85d`、`37b1442`、`363227c`、`e8235e1`、`c04ce2a`、`08a73b9`、`17a3a4f`、`4e286fb`、`349981e`、`db73f65`、`10403b6`）：
    - 禁用聚焦与显示时的 4 小时自动整页重载（`acb218b`）；曾引入失焦渲染限速（`98ca85d`），因劫持 `rAF` 破坏 Angular `NgZone` 及全局暂停 CSS 动画导致前台思考点静止与后台返回不显示回答，随后彻底移除该 DOM/rAF 注入并交由 Chromium 原生 `backgroundThrottling` 处理（保留 CUA 急停快捷键，`08a73b9`）。
    - 新增应用内更新说明与 Linux 专属功能指南弹窗（`linux-whats-new.cjs`、`release-notes.json`、`whats_new/*`），提供「本次更新」「Linux 专属功能」「历史更新」三个页签与跳转设置按钮，按完整 release tag（含 `pkgrel`）升级后自动弹出一次，并在左下角设置菜单保留「桌面版设置」入口（`37b1442`、`363227c`、`e8235e1`）。
    - 新增**关闭窗口时最小化到托盘**开关（**设置 → 常规**，`#close-to-tray-setting-item`，默认开启；关闭后发 `emit({cmd: 'QUIT'})` 彻底退出含隐藏 Mini Chat 与连接器，`4e286fb`）；开机自启支持 `GEMINI_DESKTOP_EXEC` 与非 FHS `gemini-desktop` 回退（`c04ce2a`）。
    - `will-download` 在通过上游安全 URL 校验后同步创建 `~/Downloads`、清洗去重文件名并同步调用 `item.setSavePath()` 直接落盘，异常失败弹出桌面通知（`17a3a4f`）。
    - Speak to Window 快捷键改为遵循 `speakToWindowEnabled` 设置（`db73f65`）；`native-a11y.rs` 改为跳过非编辑焦点节点查找真实非 password `EditableText` 并放宽 BFS 上限至 2048 节点 / 500ms（附 11 个纯 Rust 单测，`349981e`）；Wayland 下注入失败的剪贴板回退优先使用 `arboard` 的 `wayland-data-control`（`db73f65`）。
    - Wayland 屏幕/窗口共享重构为持久化 ScreenCast Portal + PipeWire 流复用（`linux-capture.cjs` / `linux-capture.py`，`10403b6`），支持 `GEMINI_SCREEN_CAPTURE_PYTHON` -> `/usr/bin/python3` -> `python3` 解析，并在缺少 `python-gobject`/`gst-plugin-pipewire` 等可选依赖时自动回退 Electron `desktopCapturer`（用户取消 Portal 不回退）。
- **回归验证项**：
  - 主窗口与 Mini Chat 拖动/缩放、关闭到托盘再唤起、完整重启后尺寸与位置准确恢复且不超出当前屏幕工作区；Mini Chat 多次关闭重开不卡死。
  - 顶栏无 Windows 伪窗口控制按钮残留，不遮挡网页顶部控件、返回条或登录视图。
  - Wayland 桌面（KDE / GNOME / 平铺 WM）下全局快捷键、屏幕/窗口共享及 `gemini-desktop --toggle` / `--toggle-minichat` 均正常生效。
  - 全页设置页在宽屏与窄窗口下均无截断重叠（`linux-narrow-settings-layout`），Tasks 设置页中新旧开关（含备份失败告警开关）显示与状态同步正常；切换中/英/日/韩等语言时 Linux 自定义设置项无缺失键或异常英文回退；托盘“重新加载 Gemini”可正常刷新主对话页面。

#### 3. XDG 目录规范与 Electron `userData` 统一

- **涉及提交**：`fa0b0b4`、`e4bcea6`、`f81c128`
- **主要改动**：
  - 统一配置与 Electron `userData` 至 `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/`（Electron 数据位于 `electron/` 子目录，并兼容迁移旧 `~/.config/Gemini` 数据）。
  - 已连接目录与任务数据（含任务备份）使用 `XDG_DATA_HOME/gemini-desktop`，应用日志与连接器日志使用 `XDG_STATE_HOME/gemini-desktop`，云端技能缓存使用 `XDG_CACHE_HOME/gemini-desktop`。
  - 对齐 [`gemini-desktop-bin/gemini-desktop`](gemini-desktop-bin/gemini-desktop) 启动包装脚本及 `scripts/build.sh` 中的 `DEV_ISOLATED=1` 隔离目录环境变量。
  - 跟进上游 `1.25.1` 新增的 `gemini:open-backup-folder`（`e4bcea6`）：新增 `linux-backup-folder-root` 规则与 `linux.cjs` `dataDir()`/`tasksDir()`，将备份目录校验根路径从上游硬编码的 `~/.gemini/tasks` 对齐至 `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop/tasks`。
  - 跟进上游 `1.25.4` 离线登出清理（`f81c128`）：`linux-connector-state-dir` 将 `pending_clear_accounts.json` 与离线 `connected_folders.json` 清理定位到 `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop`，并通过 `linux-connector-offline-purge`（`offlinePurgeAccount`）仅移除目标账号的 `tasks/` 子目录而不影响其他已登录账号。
- **回归验证项**：
  - `DEV_ISOLATED=1 make dev` 运行时完全隔离在 `.tmp/dev/home/`，不读写宿主 `~/.config/gemini-desktop` 等真实目录。
  - 生产运行生成的 `logs/gemini.log`、`connector.log`、`mcp_config.json`、`electron/` 会话与配置均落在标准 XDG 路径下，从旧目录升级时登录状态与已连接目录正常迁移；在普通 XDG 与 `DEV_ISOLATED=1` 环境下通过 `gemini:open-backup-folder` 均能正常打开任务备份目录并拒绝越界路径。

#### 4. 原生浏览器 OAuth 登录（`argoLib`）与连接器鉴权联动

- **涉及提交**：`7cb0da7`、`0186538`、`a7fc8f1`、`1dbed7a`、`4d8242e`、`e4bcea6`、`039f6ee`、`d34f88a`、`dc4857b`、`5044405`、`1c764af`
- **主要改动**：
  - 新增 [`gemini-desktop-bin/linux-auth.cjs`](gemini-desktop-bin/linux-auth.cjs) 模拟上游 `argoLib` 原生认证模块，实现系统浏览器 OAuth 回调与 `scopedCredentialExchange`（配合 `linux-native-addon-argolib`、`linux-enable-native-signin-*` 补丁）。
  - 原生登录激活时，连接器自动复用对应账号的 OAuth 凭证（`linux-connector-auth-init`/`signout`/`pick-auto-auth`），并在设置页隐藏冗余的 Tasks 独立授权行（`1dbed7a`）。
  - 保留回退模式下的手动 Tasks 授权入口与未授权前已连接目录的自动迁移（`7cb0da7`）。
  - 连接器实现 OAuth 令牌过期前主动刷新及遇到未授权响应时的按需刷新，同时同步清理退出登录态（`0186538`）。
  - 区分已登录会话的后台 Cookie 刷新与交互式登录。后台刷新时保留当前 Gemini 页面，主窗口关闭或隐藏时也不抢占焦点（`4d8242e`，`linux-silent-cookie-refresh-no-reload` 等补丁）；后续补充 `isProactiveCookieRefreshActive` 状态跟踪，使 Mini Chat 仅在非静默 Cookie 交换时等待认证就绪，并在后台刷新完成后刷新空闲药丸视图（`039f6ee`、`linux-minichat-wait-cookie-exchange`）；并在 Cookie 交换失败时通过 `notifyCookieExchangeFailed` 进行指数退避重试，同时监听 Electron `powerMonitor` `resume` 事件（`handlePowerResume`）在系统休眠唤醒后按真实挂钟时间重同步令牌与 Cookie 刷新定时器（`dc4857b`）。
  - 跟进上游 `1.25.1`（`e4bcea6`）：在 `linux-auth.cjs` 与 `linux.cjs` 中新增 `https://www.googleapis.com/auth/drive` 作用域，并在 `linux-auth.cjs` 中对齐上游缺失作用域检测逻辑（`REQUIRED_UPSTREAM_SCOPES`），从 `1.24.6` 升级的旧账号在启动、切换账号或令牌刷新时若缺少 `drive` 作用域会自动转入 `SIGNIN_STATUS_NEEDS_BROWSER_OAUTH` 触发重新授权（自定义 `clientId` 跳过该检查）；`d34f88a` 将 `https://www.googleapis.com/auth/flexible-api` 从 `REQUIRED_UPSTREAM_SCOPES` 移除（仅保留在请求数组 `OAUTH_SCOPES_ARRAY` 中），避免因 Google token 端点不在 `tokenResp.scope` 中回写该元 scope 而导致每次重启与刷新令牌都强制重登。上游 `gemini_native.node` 另新增内部 C++ `ProxyResolverImpl`，未新增 JS 可见的 `argoLib` 接口。
  - Cookie 交换允许区域性 Google ccTLD 域名（`5044405`）；OAuth 令牌、userinfo 与 Cookie 刷新统一复用 `linux-auth.cjs` 的 `fetchWithTimeout()`，就绪后经 `electron.net.fetch`（`credentials: 'omit'`）发起请求以遵循系统/Chromium 代理并在 `whenReady()` 后启动超时计时器（`1c764af`）。
- **回归验证项**：
  - 首次登录点击登录后跳转系统浏览器完成 OAuth，应用会话成功建立且重启保持登录。
  - 从 `1.24.6` 已有登录态（无 `drive` 作用域）升级启动或刷新令牌时，自动触发浏览器重授权流程；具备完整 7 个下发作用域（含 `drive`、不含 `flexible-api`）的 `1.25.1` 账号在重启与刷新令牌后保持已登录状态。
  - 原生登录激活时，设置页不显示多余的 Tasks 独立授权行，本地 Tasks 可直接复用同一账号令牌启动连接器。
  - 切换或退出账号能同步清理会话与连接器凭证，无串号或残留权限；令牌过期或收到 401 时可自动刷新而不中断设备注册与 Notify 流。
  - 保持对话打开并切到其他应用，触发后台 Cookie 刷新，确认对话页不重新加载、焦点不改变；关闭主窗口到托盘后重复，确认 Gemini 不会自动弹出。首次登录、切换账号与凭证失效后的重新登录仍能完成。
  - 每次跟进上游版本时核对 `argoLib` 导出的状态枚举/方法签名与 OAuth scopes 是否变化。

#### 5. 本地 Tasks 连接器核心、gRPC 通信与 P0 安全加固

- **涉及提交**：`718ce7d`、`7cb0da7`、`3d7c7e4`、`57615b8`、`cdd2db0`、`97de29e`、`782cbaa`、`561e9f3`、`8b50245`、`ffe8ba5`、`455cd27`、`e4bcea6`、`9245581`、`2180c38`、`1262d90`、`bce9c6b`、`f81c128`、`3cafd35`、`7269fe5`、`3f7aae6`、`c1c206e`、`b49400f`、`17cd33a`
- **主要改动**：
  - 实现 Go 连接器（[`gemini-desktop-bin/connector/`](gemini-desktop-bin/connector/)）按需拉起、Unix Socket IPC 通信及平台适配补丁（`linux-connector-*`），并加固 UDS 关闭流程及首次连接时主动通知目录 UI 同步状态（`8b50245`）。
  - 修正 `GeminiNotifyService` gRPC 服务路径，支持 `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` 代理环境变量及独立 `connector.log` 输出（`3d7c7e4`）。
  - 实施 P0 安全加固（`cdd2db0`、`782cbaa`）：`bubblewrap` 命令沙箱命名空间隔离与无 `bwrap` 环境受控降级、防符号链接逃逸的安全文件读写（`safeopen.go` / `view_file`）、文件修改前自动备份与保留清理、`connector.log` 轮转（`logrotate.go`）、运行态健康监控与环境恢复（`monitor.go`）以及僵尸子进程回收。
  - 在设置页提供命令沙箱开关及文件工具全文件系统访问开关（切换受限已连接目录 vs 上报 `CapabilityFullFSAccess = 497`，`97de29e`、`85f9308`），并支持沙箱策略热重载与能力位实时同步（`SET_SANDBOX_POLICY` 透传 `browser_tools`/`browser_script_tools`，`561e9f3`）。
  - 网络监控忽略常见容器／虚拟机网卡及链路本地地址。网络变更时保留健康的任务流并重试失败的会话，休眠唤醒后仍会重连；刷新令牌期间保留已建立的流，收到成功的 `ConnectAck` 后重置重连退避，并通过 HTTP/2 PING 探测失效连接（`ffe8ba5`）。
  - 同一对话开始新一轮工具调用时，即使会话键未变也重新发布 `SET_SESSIONS`。连接器清除会话失败标记并立即检查和启动所需的任务流（`455cd27`，`linux-turn-lifecycle-republish-on-start`）。
  - 限制子进程继承标准输出／错误管道造成的退出等待。命令与 Python 工具的等待响应可随请求取消而返回，命令输出截断和 Protobuf 字符串编码均处理无效 UTF-8。可用 `GEMINI_CONNECTOR_TOOL_LOG` 调整工具日志详细程度，显式的 `--tool_log_detail` 优先（`455cd27`）。
  - 跟进上游 `1.25.1`（`e4bcea6`）：`native.rs` 的 `open_current_user_named_pipe_fd` 新增可选 `expected_pid` 参数并通过 `SO_PEERCRED` 校验 `cred.pid`；连接器实现 24 小时备份保留期与 14 天未使用任务清理、按账号持久化 `alertOnBackupFailure`（默认开启，关闭时备份失败记录 `skipped` 并放行编辑）、备份目录 `.owner` 属主记录与退出登录 `DropBackupOwners` 清理、`GET_BACKUP_INFO`（要求存在真实备份文件才返回 `has_backups: true`）与 `SET_ALERT_ON_BACKUP_FAILURE` IPC、`LIST_FOLDERS` 补充 `alert_on_backup_failure`/`account_key`、`MOUNT_FOLDER` 支持 `confirmed_path` 并拒绝 `/` 根目录返回 `FAILED_DRIVE_ROOT`、`BACKUP_OUTCOME` 统一 snake_case 工具名；同步修复 `grpc.go` 中 `Stream.stopCancel` 竞态并将 `linux-tasks-auth-fields` 合并为单点匹配。
  - 新增默认关闭的文件修改前备份总开关（`9245581`）：在设置页与策略中新增 `fileBackups`（默认 `false`，支持环境变量 `GEMINI_ENABLE_FILE_BACKUPS` 覆盖，并通过 `SET_SANDBOX_POLICY` 的 `file_backups` 字段热同步给连接器）；关闭时编辑跳过备份且不触发备份失败告警，开启后沿用 24 小时备份保留与 `alertOnBackupFailure` 逻辑。
  - 相邻轮次会话保留（`2180c38`、`1262d90`）：为每个会话键增加移除宽限期与续轮交接（`handoff`），并在 `ConnectAck` 时重试失败会话，避免多轮工具调用之间频繁重建流。
  - 批量只读工具调用并行化（`bce9c6b`）：连接器对同批次只读工具调用并发分发执行以降低多步检索延迟。
  - 跟进上游 `1.25.4` 登出清理加固（`f81c128`）：`native.rs` `remove_tree_best_effort` 改为返回 `bool` 并使用 `symlink_metadata` 避免跟随符号链接；主进程新增离线清理规则（`linux-connector-state-dir`、`linux-connector-ipc-ic`、`linux-connector-ipc-sg`、`linux-connector-pending-clears-read/write`、`linux-connector-offline-purge`）；Go 连接器新增 `SessionManager.AbortAccountAndWait`、`FolderStore` `PendingPurge` / `RetryPendingPurges` 及 `ClearAccount` 按账号任务目录清理（先清令牌并中止等待会话，失败保留 `pendingPurge` 标记并在启动/定时清理重试）。
  - 会话生命周期与跨发行版沙箱加固（`3cafd35`、`7269fe5`、`3f7aae6`、`c1c206e`、`b49400f`、`17cd33a`）：按会话 key 隔离代数防止幽灵重连（`3cafd35`）；网页端提前发出 `turn-lifecycle: complete` 时保持本地工具流存活 10 分钟并保护在途工具与 `reopenFresh`（`7269fe5`）；启动时主动探测已有 Unix socket，冲突时以退出码 64 退出（`3f7aae6`）；已建连 >= 5 秒的流发生重置（EOF/`io.ErrClosedPipe`/`Internal`/`Unavailable`）时跳过 2 秒退避立即重连（`c1c206e`）；`bwrap` 新增 Fedora/RHEL `/etc/pki`、`/etc/crypto-policies` 绑定（`b49400f`）与 NixOS `/nix/store` 等只读绑定、`PATH` 过滤及 `SSL_CERT_FILE`/`NIX_SSL_CERT_FILE` 白名单（`17cd33a`）。
- **回归验证项**：
  - 启用本地 Tasks 时连接器按需拉起，`openCurrentUserNamedPipeFd` 仅接受同 UID 且匹配受管 PID 的连接器 UDS；代理环境下设备注册（`RegisterDevice`）、心跳与双向流正常工作，`connector.log` 按预期大小轮转。
  - 运行任务时增删容器网卡，或在后台刷新令牌，确认健康的任务流不会误报 `Client stream disconnected`。断网恢复及休眠唤醒后能重连，同一对话的下一轮工具调用能重新建立任务流。
  - 文件访问受限状态下，`list_dir`、`view_file`、`write_to_file`、`replace_file_content`、`multi_replace_file_content`、`find_by_name`、`grep_search`、`find_folders`、`connect_folders` 均拒绝越界路径与 symlink 逃逸；尝试连接 `/` 根目录返回 `FAILED_DRIVE_ROOT` 并弹出提示，连接用户主目录或其上层目录时弹出确认；开启全文件系统开关后注册上报 capability `497`。
  - 默认关闭文件备份时编辑文件不生成备份；开启**文件修改前备份**（`fileBackups: true`）后，覆写/替换前正确生成 24 小时保留期的备份并写入 `.owner`，仅存在 `.owner` 无备份文件时 `GET_BACKUP_INFO` 返回 `has_backups: false`，退出登录后清理属主标记；切换**备份失败时提醒**后按预期拦截或放行写入；命令工具（`run_command`、`command_status`、`send_command_input`）遵守沙箱策略且命令结束或超时后无僵尸进程残留。
  - 启动会留下持有输出管道的后台子进程的命令，确认主命令退出后能及时返回；取消工具请求时等待能结束。用含多字节字符和非法字节的输出验证截断及 Protobuf 响应，确认返回合法 UTF-8 且任务流继续工作。
  - 退出账号时确认先中止对应账号在途会话再清理该账号 `tasks/` 目录与 `.owner` 标记（保留其他账号数据），连接器离线时写入 `pendingPurge` 并在下次启动或定期清理时完成补清。

#### 6. 连接器扩展工具：本地 MCP、`run_python`、CDP 浏览器工具、云端技能、多模态附件与 Google Drive

- **涉及提交**：`57615b8`、`85f9308`、`1a53316`、`d1d44f5`、`9a8c430`、`def81f0`、`b3084fc`、`ddb9216`、`e4bcea6`、`bce9c6b`
- **主要改动**：
  - **本地 MCP**（`57615b8`、`85f9308`、`def81f0`、`ddb9216`、`bce9c6b`）：支持 `list_mcp` / `list_mcp_servers` 别名与 `execute_mcp`，已迁移至官方 `github.com/modelcontextprotocol/go-sdk v1.9.0`（支持 stdio、Streamable HTTP 与 Legacy SSE 自动回退，并行初始化/列举服务并在轮次间保持客户端常驻，并将工具返回的图片/音频/资源经 Scotty 上传为 `FunctionResponse.Attachments`），并在设置页提供接入 Antigravity `~/.gemini/config/mcp_config.json` 开关。
  - **聊天与工具多模态附件**（`ddb9216`）：补齐 `UserQueryAttachment` / `AttachmentBlob` / `FileRawContents` proto；`view_file` / `read_file` 支持图片、PDF、Office 与音视频上传 Scotty（> 4 MiB 或 > 4096px 图片自动降采样为 JPEG）；`write_to_file` 支持通过 `DownloadUri`（`https://contribution*.usercontent.google.com`）下载聊天附件落盘。
  - **Python 工具**（`1a53316`）：实现 `run_python` 工具并上报 capability `471`，复用 `python3` 与命令沙箱配置。
  - **CDP 浏览器工具**（`d1d44f5`、`9a8c430`）：实现 13 个浏览器控制工具（`browser_list_pages`、`browser_new_page`、`browser_select_page`、`browser_navigate`、`browser_snapshot`、`browser_find`、`browser_scroll`、`browser_click`、`browser_fill`、`browser_fill_form`、`browser_wait_for`、`browser_handle_dialog`、`browser_evaluate_script`）并对应 capabilities `569`/`570`；默认关闭，设置页提供总开关与脚本执行子开关，探测本机 `9222`/`9223` 或读取 `GEMINI_BROWSER_CDP_URL` / `browser.json`。
  - **云端技能**（`b3084fc`）：实现 `install_cloud_skill` 与 `package_and_upload_skill`（对应核心 capability `524`），技能缓存于 `${XDG_CACHE_HOME:-~/.cache}/gemini-desktop/` 并向命令/Python 沙箱只读或按需挂载。
  - **Google Drive 工具**（`e4bcea6`，上游 `1.25.1` 新增）：实现 `download_from_drive`、`export_from_drive`（7 种导出格式：`csv`/`docx`/`html`/`pdf`/`pptx`/`txt`/`xlsx`）与 `upload_to_drive`（28 种上传 MIME 映射与 12 种 Workspace 转换格式，支持 `ConvertToWorkspaceFormat` 失败回退）；强制 100 MiB 大小限制、240s 超时、同源重定向与上传会话 URL 校验、按账号隔离的 Bearer 令牌与单次 401 自动刷新、`O_NOFOLLOW` + `/proc/self/fd` 防 TOCTOU 符号链接校验（截断前校验路径）、下载覆写前备份，以及上传至共享目录/共享云端硬盘前的 `IgnoreSharedFolderWarning` 确认拦截。
- **回归验证项**：
  - stdio、Streamable HTTP 与 Legacy SSE MCP 服务在开启对应配置或 Antigravity 开关后可正常列举并执行工具，多模态工具输出可正常作为附件传给模型。
  - `view_file` / `read_file` 对图片（含大图降采样）、PDF、Office 文档可正常上传并返回附件，普通文本与非多模态二进制不回归；`write_to_file` 可通过合法 `DownloadUri` 下载聊天附件并拒绝非法域名/协议。
  - `run_python` 正常执行且受当前命令沙箱开关约束。
  - 浏览器工具默认不开启且不上报 `569`/`570`；仅打开总开关时上报 `569` 且拦截 `browser_evaluate_script`；开启脚本子开关后上报 `570`，通过 Chrome（`9222`）或 Cromite（`9223`）可完整执行页面操作。
  - 云端技能安装与打包上传链路正常，且安装后的技能目录在沙箱内可被命令/Python 正常读取。
  - Google Drive 下载、导出与上传链路正常：拒绝非法文件 ID、跨源重定向、越界路径与符号链接逃逸，写入前校验目标且不误截断未授权文件，上传至共享目录时按预期提示确认，遇到 401 时按账号刷新令牌并重试一次。

#### 7. 开发调试、多发行版打包与 CI/CD 发布

- **涉及提交**：`2f1b6a7`、`1239243`、`0d0f429`、`782cbaa`、`b3f959f`、`6c85a07`、`979d808`、`859a47c`、`fa6e7ef`、`afe83a5`、`fb0b83b`、`7db17b3`、`f2777ea`、`d0d6d5a`、`ddb9216`、`042f694`、`c5a3044`、`aa819cf`、`21fb820`、`c09e68d`、`88d35e4`、`a5f8444`、`f4f675d`、`672fa8c`、`e4bcea6`、`966b3d7`、`45b6873`、`e8b13b5`、`70f1c34`、`b4e5402`、`f393f09`、`e49b4b5`、`abecbdc`、`1df0fde`、`3f4c243`、`f81c128`、`76ab17b`、`d68db96`、`37b1442`、`e8235e1`、`10403b6`、`53c8e4a`
- **主要改动**：
  - 新增 [`Makefile`](Makefile)、[`scripts/build.sh`](scripts/build.sh)、[`scripts/release.sh`](scripts/release.sh) 与 [`.github/workflows/release.yml`](.github/workflows/release.yml)，统一管理测试、开发调试、多发行版打包（`.pkg.tar.zst`、`.deb`、`.rpm`、`.AppImage`）以及 AUR / GitHub Release 发布流程（`1.25.1` 已发布至 `v1.25.1-7`，开发基线已升级至 `1.25.4`）；`PKGBUILD`、`scripts/aur.sh` 与 `scripts/build.sh` 支持预下载 Go 模块至 `GOMODCACHE` 以保持离线打包测试兼容（`ddb9216`、`70f1c34`）。
  - CI 自动同步发布 `gemini-desktop-linux`、`-bin`、`-git` 三个 AUR 包并在包描述中标明非官方版本（`fb0b83b`、`7db17b3`）；在 `.gitignore` 中忽略 `gemini-desktop-bin` 下的 `makepkg` 构建产物（`f2777ea`）；发布工作流在 `main` 预热 Go 与 Rust 构建缓存（`45b6873`）并直接从当前检出源码构建手写测试标签（`e8b13b5`）。
  - `make dev` 优先调用真实 `/usr/lib/electron44/electron` 二进制绕过 Arch wrapper 对调试开关的屏蔽（`1239243`），缓存已补丁的 `app` 目录以加速增量开发启动（`70f1c34`）；`prepare.cjs` 批量应用 `ast-grep` 规则（按文件分组运行 `ast-grep scan`）且 `build.sh` 调低 `.deb` 压缩等级以缩短构建耗时（`b4e5402`）。
  - CI 工作流安装 Arch `PKGBUILD` 构建依赖并禁用 debug split package（`0d0f429`），启用容器 `--init` reaper 修复孤儿/僵尸孙进程导致的测试挂起（`782cbaa`）。
  - 在包描述、桌面入口和中英文 README 中明确说明项目是 Google 官方 Gemini 桌面应用的非官方 Linux 移植版（`aa819cf`、`21fb820`、`c09e68d`）。
  - 新增 [`scripts/check_upstream.py`](scripts/check_upstream.py) 与 `make check-upstream`，逐项报告 Windows（`prod`/`teamfood`/`dogfood`/`dev`，`x64`/`arm64`）与 macOS（`prod`/`teamfood`/`dogfood`，`arm64`）渠道及架构的版本比较结果，任一路查询失败时以非零状态退出（`88d35e4`、`a5f8444`、`f4f675d`、`672fa8c`）。
  - `make dev` 新增 `DEV_TOOL_LOG` 与实时日志尾随（`76ab17b`），修复退出时 `will-quit` 重入并等待应用完全退出（`d68db96`）；新增 `scripts/render_release_notes.py` 从 `release-notes.json` 自动生成双语 GitHub Release 说明（`37b1442`、`e8235e1`）；修复本地 `cmd_arch` `tar` 漏打包 `userscripts` 目录，并将 `linux-capture.*`、`linux-core.test.cjs` 接入打包与 `make test`（`10403b6`、`53c8e4a`）。
- **回归验证项**：
  - `make test` 在本机与容器环境中全量通过。
  - `make dev` 增量缓存命中时正常启动且保持 `--remote-debugging-port=9224` 供 CDP 调试连接；`prepare.cjs` 批量扫描与单文件规则匹配结果完全一致。
  - 运行 `uv run python -m unittest discover -s scripts -p test_check_upstream.py`，验证上游版本较新、相同、较旧及查询失败的输出和退出状态。
  - 核对 `PKGBUILD`、`.SRCINFO` 与桌面入口的说明，确认英文及中文桌面入口均标明为非官方 Linux 移植版。
  - 上游版本升级时，通过 `make bump PKGVER=... CRX_URL=...` 更新 `PKGBUILD`、`.SRCINFO` 并创建版本标签，再运行 `make build` 验证四种格式的安装包均可构建。

#### 8. 内置与自定义用户脚本、开发者工具菜单与本地 CDP 调试

- **涉及提交**：`f87eb77`、`5676e02`、`e5d8101`、`9f9a63c`、`ca67a15`、`8f1e6a8`、`f371e85`、`a93b7cd`、`cbd7cc0`、`998e6d9`、`2263afb`、`afa3bdc`、`e2f5bc5`、`0763c4c`、`64af075`、`b4ebc50`、`f81c128`、`98ca85d`、`4591539`、`6c7c389`、`bd7c5d0`、`fe8a818`、`f853483`、`32f6bae`
- **主要改动**：
  - **脚本注入与独立控制**：新增 [`gemini-desktop-bin/linux-userscripts.cjs`](gemini-desktop-bin/linux-userscripts.cjs) 与 [`gemini-desktop-bin/linux-settings-userscripts.js`](gemini-desktop-bin/linux-settings-userscripts.js)，仅向 `https://gemini.google.com/`（区分 `main` 与 `minichat` 视图）注入启用的脚本；在 **设置 → 脚本** 将**内置脚本**置顶并独立控制（随包附带 [`userscripts/wide-chat.js`](userscripts/wide-chat.js)、[`userscripts/export-chat.js`](userscripts/export-chat.js) 与 [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js)，均默认关闭，支持 `@name:<lang>`/`@description:<lang>` 头部与运行时 `geminiUserscript.locale`/`t()` 国际化，并同步 `1.25.4` 的 `role="tab"`/`tabpanel`/`switch` ARIA 属性），下方“启用自定义用户脚本”总开关及 `fs.watch`（300ms 防抖）热重载仅作用于自定义目录 `~/.config/gemini-desktop/userscripts/*.js`（`f87eb77`、`9f9a63c`、`ca67a15`、`f371e85`、`f81c128`）。
  - **新增内置脚本功能**：新增 [`userscripts/export-chat.js`](userscripts/export-chat.js)（入口挂载于会话菜单，重设计导出弹窗，支持 Markdown/JSON/纯文本导出、提取 `spark-thinking-steps` 思考步骤与 JSON `includeMeta` 控制，`a93b7cd`、`998e6d9`、`e2f5bc5`）与 [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js)（按策略自动放行操作，主窗口内联挂载于屏幕共享按钮旁并贴合 Gemini Lumi 菜单与字号样式，`cbd7cc0`、`2263afb`、`afa3bdc`、`0763c4c`）。
  - **大图层弹窗代码查看器、列表展示与文件操作**：点击“查看”弹出带行号、行数/大小统计、自动换行（Word Wrap）开关、“复制代码”、“外部打开”（仅自定义脚本）与 `Esc`/遮罩关闭的弹窗预览；明确脚本按钮位置说明并支持列表描述自动换行，同时配合全页设置页放宽列表高度与查看器尺寸；支持打开脚本目录与二次确认删除自定义脚本（内置脚本受保护不可改删，打包脚本校验 `userscripts/*.js` 语法并安装至包内）（`9f9a63c`、`ca67a15`、`f371e85`、`64af075`、`b4ebc50`）。
  - **三层安全恢复机制**：支持启动安全模式（`--safe-mode`、`--disable-userscripts` 或环境变量 `GEMINI_DISABLE_USERSCRIPTS=1`，暂停全部内置与自定义脚本并在设置页提示）；在设置页右上角、警示横幅及系统托盘菜单（存在已启用脚本时显示）提供一键**禁用全部脚本**；监听 `render-process-gone`（排除 `clean-exit`），若页面已注入脚本则自动暂停本次会话所有脚本并提供恢复/禁用入口（`f371e85`）。
  - **开发者工具菜单与随机端口本地 CDP**：新增托盘、主界面/子窗口及 Mini Chat 右键菜单中的“检查元素”与“打开开发者工具”入口（`5676e02`、`e5d8101`），并由 **显示开发者工具菜单**（`showDevToolsMenu` / `GEMINI_SHOW_DEVTOOLS`，默认关闭）总开关实时控制全部菜单显隐；新增 **启用本地 CDP 调试（随机端口）**（`cdpEnabled` / `GEMINI_ENABLE_CDP`，通过 `linux-cdp-configure` 绑定 `--remote-debugging-port=0` 与 `--remote-debugging-address=127.0.0.1`，读取 `DevToolsActivePort` 显示可复制的监听地址），并在 UI 中区分开启/关闭重启提示与命令行 `--remote-debugging-port` 覆盖提示（`ca67a15`、`8f1e6a8`）。
  - **后续内置脚本与能力增强**（`98ca85d`、`4591539`、`6c7c389`、`bd7c5d0`、`fe8a818`、`f853483`、`32f6bae`）：大幅降低内置脚本 DOM 监听与回流开销（`98ca85d`）；新增 `@run-at document-start` 早期注入支持（`6c7c389`）；内置脚本扩充至 7 个，新增 [`userscripts/default-tasks-mode.js`](userscripts/default-tasks-mode.js)（`4591539`）、[`userscripts/task-thinking-level.js`](userscripts/task-thinking-level.js)（`6c7c389`）、[`userscripts/continue-in-new-task.js`](userscripts/continue-in-new-task.js)（`fe8a818`、`f853483`）与 [`userscripts/focus-input-after-voice.js`](userscripts/focus-input-after-voice.js)（`32f6bae`，含打字期零回流、SPA 切会话防误抢焦点、菜单保护与 Quill 光标定位）；[`userscripts/export-chat.js`](userscripts/export-chat.js) 支持滚动 `chat-history` `infinite-scroller` 自动加载完整历史（`fe8a818`、`f853483`）；[`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js) 拦截 `remote computer`/云端沙箱授权卡片防误锁云端容器（`bd7c5d0`）。
- **回归验证项**：
  - 仅在 `https://gemini.google.com/` 页面生效（不注入内部设置页/叠加层或第三方站点）；自定义总开关关闭时不影响已启用的内置脚本；8 个内置脚本默认关闭，开启后挂载/执行正常且关闭或重载时完整清理副作用。
  - 修改自定义脚本后若开启热重载能自动清理旧副作用（`onCleanup` / 返回清理函数）并重新执行；点击“查看”可正常弹窗阅读/切换自动换行/复制源码并按 `Esc` 关闭。
  - 传入 `--safe-mode` / `--disable-userscripts` / `GEMINI_DISABLE_USERSCRIPTS=1` 时跳过全部脚本执行；触发非 `clean-exit` 渲染进程崩溃或点击托盘/设置“禁用全部脚本”时正确暂停或关闭全部脚本。
  - **显示开发者工具菜单**关闭时托盘与主窗口/Mini Chat 右键不显示开发者工具项，开启后实时出现且 Mini Chat 弹出右键菜单时不误触发失焦隐藏；开启或关闭本地 CDP 均提示需重启生效，且当命令行已指定 `--remote-debugging-port`（如 `make dev`）时正确显示覆盖提示；[`gemini-desktop-bin/linux-userscripts.test.cjs`](gemini-desktop-bin/linux-userscripts.test.cjs) 全部 32 项单测通过。

#### 9. Linux 电脑控制（Computer Use）

- **涉及提交**：`5979fa6`、`654a113`、`a41372d`、`f83f27f`
- **主要改动**：
  - 在 `gemini-desktop-bin/connector/internal/cua/` 中以纯 Go（保持 `CGO_ENABLED=0`）实现 Linux X11 与 Wayland（`wlr` / `xdg-desktop-portal` / `PipeWire`）桌面截图、鼠标/键盘输入、按键组合与窗口聚焦/列表工具（`CapabilityComputerUse = 492`，默认关闭）。
  - 支持聚焦已有窗口、过滤自身 PID、开关状态实时通知、X11/Wayland 坐标边界与策略加固、托盘「停止电脑控制」与临时全局急停快捷键 `Ctrl+Shift+Esc`（可通过 `GEMINI_CUA_STOP_SHORTCUT=none` 禁用），并在 IPC 单测中同步 `CUA_STOP` 消除竞态。
- **回归验证项**：
  - 默认关闭时不上报 capability `492` 且不注册 `Ctrl+Shift+Esc`；开启并运行时托盘急停项与快捷键生效，结束后自动注销；Go `internal/cua` 与 `internal/ipc` 并发竞态测试通过。

#### 10. 上游 `1.28.7-4` ～ `1.31.1-1` 升级、`aarch64` 支持与连接器/Wayland 加固

- **涉及提交**：`69f72a6`、`c3f98af`、`41f70b7`、`133455f`、`e5e94aa`、`b098cf8`、`18bc260`、`45f3bb7`、`da1b75f`、`906f138`、`0d13e34`、`a2229db`、`fba5fbb`
- **主要改动**：
  - **多架构打包与代理同步**（`c3f98af`、`41f70b7`、`133455f`、`da1b75f`）：参数化 `scripts/build.sh` 与 GitHub Actions 原生 `aarch64` 打包矩阵；拉起 `gemini-connector` 前同步解析 CLI、GNOME `gsettings` 与 KDE `kioslaverc` 桌面代理环境变量以消除启动竞态。
  - **Wayland 与应用内弹窗修复**（`69f72a6`、`e5e94aa`、`45f3bb7`）：组合 RemoteDesktop 会话中移除 `ScreenCast.SelectSources` 的 `persist_mode` 与 `restore_token`；修复更新日志弹窗 `readState()` 缺少默认路径导致每次启动弹出的问题；窗口未获焦时跳过主视图与更新弹窗 `webContents.focus()` 以修复 KDE Wayland `demandsAttention`。
  - **上游 `1.30.5` 深度适配与连接稳定性**（`b098cf8`、`18bc260`、`906f138`）：实现纯 Go AT-SPI2 / SoM（`read_screen`/`read_som`/`click_element`）、`type` 像素稳定化、Wayland MiniChat `plain` 形状与窄屏设置页适配；将 `RegisterDevice` 心跳调至 240s、HTTP/2 空闲超时调至 5m、Ping 间隔调至 310s，消除 `too_many_pings` 断连并保持在线状态与长连常热。
  - **内置脚本与上游 `1.31.1` 发布**（`0d13e34`、`a2229db`、`fba5fbb`）：新增第 8 个内置脚本 [`userscripts/wrap-code-blocks.js`](userscripts/wrap-code-blocks.js)（`@target all`）；同步上游 Windows Teamfood `1.31.1`，重适配全部 107 条 `ast-grep` 规则，兼容 `ENABLE_LIVE_CUA` 与动态 `extraArgs` / `LIVE_CUA_EVENT` 透传，在 Go 连接器中对齐 `LIVE_CUA_CONFIRM` / `LIVE_CUA_POINTER_READY` IPC 命令，并发布 `v1.31.1-1`。
- **回归验证项**：
  - `1.31.1` 下全部 107 条补丁精确匹配且 `make test`、`DEV_PREPARE_ONLY=1 make dev` 全绿；`wrap-code-blocks.js` 在主窗口与 Mini Chat 中对 Markdown/纯文本代码块默认折行并保留手动切换状态。
  - 真实桌面登录态下 `gemini-connector` 自动完成 UDS 握手、代理同步与 `RegisterDevice`，无 `too_many_pings` 断连；未获焦切换窗口时不触发 KDE Wayland `demandsAttention`。
  - GitHub Actions `x86_64` 与 `aarch64` 打包矩阵及 AUR 同步通过。

</details>

### 提交索引

<details>
<summary>展开全部提交记录（按时间正序）</summary>

> 提交范围：`75953f2..fba5fbb`（共 177 个提交；表格收录主要功能与发布节点）

| 提交 | 日期 | 归属模块 | 改动摘要 |
| --- | --- | --- | --- |
| `a654d12` | 2026-11-28 | 桌面布局 / 协议 / AppImage | 新增自包含 AppImage 打包，修复 Linux 顶栏重叠并对齐 notify protos |
| `718ce7d` | 2026-12-01 | 1.24.6 移植 | 基于 Windows Teamfood `1.24.6` 移植 `gemini-desktop-bin`，集成连接器与标题栏修复 |
| `7cb0da7` | 2026-12-02 | 连接器 / Tasks 授权 | 连接器按需拉起，新增设置页 Tasks 授权 UI，迁移授权前已连接目录 |
| `3d7c7e4` | 2026-12-02 | 连接器 / gRPC | 修正 `GeminiNotifyService` gRPC 路径，支持代理环境变量与 `connector.log` |
| `a1bbb35` | 2026-12-02 | 文档 | 记录 Windows `1.24.6` Arch Linux 移植与端到端验证结果 |
| `8b13a1b` | 2026-12-02 | 工程维护 | 清理代码 |
| `4aff1c3` | 2026-12-02 | 文档 | 新增根目录 `README.md` |
| `57615b8` | 2026-12-02 | 连接器 / MCP | 移除连接器源码符号链接并兼容 `list_mcp` 工具名别名 |
| `f4dd74d` | 2026-12-02 | 打包 | 将 `PKGBUILD` 源码源切换为 GitHub `gemini-desktop-linux` |
| `cdd2db0` | 2026-12-02 | 连接器安全 | P0 安全加固：`bwrap` 隔离、`view_file` 安全打开、日志轮转、监控与环境恢复 |
| `b3f959f` | 2026-12-02 | 版本发布 | 更新版本至 `1.24.6-2`（含 P0 连接器加固） |
| `97de29e` | 2026-12-02 | Tasks 设置 | 新增用户可配置的命令沙箱与文件工具访问范围开关 |
| `6c85a07` | 2026-12-02 | 版本发布 | 更新版本至 `1.24.6-3`（含沙箱开关） |
| `e477cfd` | 2026-12-02 | 文档 | 新增 `gemini-desktop-linux` AUR 发布指南 |
| `8299672` | 2026-12-02 | 工程维护 | 停止跟踪 `agy-gemini` 目录 |
| `20eace9` | 2026-12-02 | 本地化 | 为 Linux 自定义 Tasks 设置项补全多语言本地化文案 |
| `979d808` | 2026-12-02 | 版本发布 | 更新版本至 `1.24.6-4`（含本地化设置文案） |
| `849e0e4` | 2026-12-02 | 工程维护 | 停止跟踪 `docs` 目录 |
| `a9196df` | 2026-12-02 | 工程维护 | 删除旧子目录冗余的 `gemini-desktop-bin/README.md` |
| `85f9308` | 2026-12-02 | 连接器 / MCP / FS | 新增本地 stdio MCP 桥接并对齐全文件系统 capability `497` |
| `2f1b6a7` | 2026-12-02 | 构建 / CI | 新增 `Makefile`、多发行版打包脚本与 GitHub Release 工作流 |
| `1a53316` | 2026-12-02 | 连接器 / Python | 实现 `run_python` 工具与 capability `471` |
| `1239243` | 2026-12-02 | 开发脚本 | 绕过 Arch `electron44` wrapper，使 `make dev` 调试开关生效 |
| `0186538` | 2026-12-02 | 连接器 / 鉴权 | 实现过期 OAuth 令牌的主动与按需自动刷新 |
| `859a47c` | 2026-12-02 | 版本发布 | 发布版本更新至 `v1.24.6-5` |
| `d1d44f5` | 2026-12-02 | 连接器 / 浏览器 | 实现 13 个 CDP 浏览器工具及 capabilities `569`/`570` |
| `9a8c430` | 2026-12-02 | Tasks 设置 | 在设置页新增默认关闭的 CDP 浏览器工具开关与脚本执行子开关 |
| `222ee45` | 2026-12-02 | 文档 | 更新 Linux 桌面功能与多发行版安装说明 |
| `8be80af` | 2026-12-02 | 文档 | 补充 Tasks 浏览器控制项说明 |
| `def81f0` | 2026-12-02 | 连接器 / MCP | 新增 Antigravity MCP 配置接入开关并支持 Streamable HTTP 传输 |
| `0d0f429` | 2026-12-02 | CI | 在 `build-arch` 中安装 `PKGBUILD` 依赖并禁用 debug split package |
| `66e7419` | 2026-12-02 | 本地化 | 导出浏览器工具设置文案键名以支持多语言本地化 |
| `782cbaa` | 2026-12-02 | CI / 测试 | 启用容器 init reaper 并在测试中处理僵尸孙进程 |
| `8bf691e` | 2026-12-02 | 桌面窗口 | 在 move/resize 与 show 时持久化并恢复主窗口与 Mini Chat 边界 |
| `fa6e7ef` | 2026-12-02 | 版本发布 | 发布版本更新至 `v1.24.6-6` |
| `b3084fc` | 2026-12-02 | 连接器 / 技能 | 实现 `install_cloud_skill` 与 `package_and_upload_skill`（capability `524`） |
| `fa0b0b4` | 2026-12-02 | XDG 配置统一 | 将配置与 Electron `userData` 统一迁移至 XDG `gemini-desktop` 目录 |
| `a7fc8f1` | 2026-12-02 | 原生登录 | 新增 `linux-auth.cjs` 实现原生浏览器 OAuth 登录（`argoLib`） |
| `1dbed7a` | 2026-12-02 | 设置 UI | 原生登录激活时隐藏冗余的 Tasks 独立授权行 |
| `97cd068` | 2026-12-02 | 顶栏样式 | 在原生窗口边框下精简顶栏样式与布局 |
| `7ff3ae8` | 2026-12-02 | 文档 | 整理 `75953f2` 以来的改动记录与上游回归验证参考 |
| `32124b2` | 2026-12-02 | 桌面布局 / 菜单 | 移除自定义顶栏、启用自动隐藏原生菜单并在 Preferences 菜单添加桌面版设置入口 |
| `afe83a5` | 2026-12-02 | 版本发布 | 发布版本更新至 `v1.24.6-7` |
| `fb0b83b` | 2026-12-02 | CI / AUR | 自动发布 source、bin、git 三个 AUR 包 |
| `7db17b3` | 2026-12-02 | AUR | 在包描述中标明非官方版本 |
| `f2777ea` | 2026-12-02 | 工程维护 | 在 `.gitignore` 中忽略 `gemini-desktop-bin` 下的 makepkg 构建产物 |
| `561e9f3` | 2026-12-02 | Tasks / Wayland 快捷键 | 沙箱策略热重载与能力位实时同步；修复 Wayland 全局快捷键（`GlobalShortcutsPortalPreferredTrigger`、Wayland 跳过 `bounds` 全屏抑制）并新增 `--toggle` |
| `d0d6d5a` | 2026-12-02 | 版本发布 | 发布版本更新至 `v1.24.6-8` |
| `b9f7e16` | 2026-12-02 | 文档 | 记录 Wayland 快捷键修复并折叠改动记录章节 |
| `5c453ce` | 2026-12-02 | 文档 | 在折叠区块内补充提交范围标记 |
| `8b50245` | 2026-12-02 | 连接器 / IPC | 加固 UDS 关闭流程并在首次连接时通知目录 UI |
| `0718db6` | 2026-12-02 | Wayland / Mini Chat | 支持 Wayland 全屏共享并修复 Mini Chat 重开界面卡死 |
| `ddb9216` | 2026-12-02 | 连接器 / MCP / 附件 | 迁移 MCP 客户端至官方 Go SDK v1.9.0 并补全聊天与工具附件全链路 |
| `9ff3e2a` | 2026-12-02 | 文档 | 记录 Wayland、Unix Socket、MCP SDK 与附件改动 |
| `042f694` | 2026-12-02 | 版本发布 | 发布版本更新至 `v1.24.6-9` |
| `957067a` | 2026-12-02 | 文档 | 新增英文 README |
| `4d8242e` | 2026-12-03 | 鉴权 / 桌面窗口 | 后台 Cookie 刷新不抢占焦点、不重载当前页面 |
| `ffe8ba5` | 2026-12-03 | 连接器 / gRPC | 减少网络变更和令牌刷新引起的任务流误断开 |
| `455cd27` | 2026-12-03 | Tasks / 命令 / 协议 | 修复同一会话后续轮次的工具流启动、子进程管道等待与 UTF-8 编码 |
| `c5a3044` | 2026-12-03 | 版本发布 | 发布版本更新至 `v1.24.6-10` |
| `aa819cf` | 2026-12-03 | 打包 | 将包描述与桌面入口统一为非官方 Linux 移植版 |
| `21fb820` | 2026-12-03 | 版本发布 | 发布版本更新至 `v1.24.6-11` |
| `c09e68d` | 2026-12-03 | 文档 | 中英文 README 明确项目是 Gemini 桌面应用的 Linux 移植版 |
| `88d35e4` | 2026-12-03 | 上游版本检查 | 新增 Windows Teamfood / Dogfood 版本查询与测试 |
| `a5f8444` | 2026-12-03 | 开发脚本 | 新增 `make check-upstream` |
| `7fb8402` | 2026-12-03 | 文档 | 更新上游回归验证清单与改动记录 |
| `f4f675d` | 2026-12-03 | 上游版本检查 | 并行检查 macOS 与 Windows 上游版本 |
| `672fa8c` | 2026-12-03 | 上游版本检查 | 新增 Windows Prod 与 Dev 上游渠道查询 |
| `e4bcea6` | 2026-12-03 | 1.25.1 升级 | 升级至上游 `1.25.1`（Google Drive 工具、24 小时备份与告警控制、根目录拒绝、`drive` 作用域重授权、82 条补丁与 `SO_PEERCRED` PID 校验） |
| `c39e322` | 2026-12-03 | 文档 | 更新中英文 README 以同步上游 `1.25.1` 改动 |
| `c4c126e` | 2026-12-03 | 桌面窗口 / Mini Chat | 支持通过命令行 `--toggle-minichat` 切换 Mini Chat |
| `039f6ee` | 2026-12-03 | Mini Chat / 鉴权 | 非静默 Cookie 交换期间等待认证就绪，并在后台刷新后同步刷新空闲 Mini Chat 药丸视图 |
| `6651059` | 2026-12-03 | 文档 | 更新中英文 README 记录 Mini Chat 命令行切换与鉴权同步修复 |
| `9245581` | 2026-12-03 | Tasks 设置 / 连接器 | 新增默认关闭的文件修改前备份总开关（`fileBackups` / `GEMINI_ENABLE_FILE_BACKUPS`） |
| `d34f88a` | 2026-12-03 | 鉴权 | 从 `REQUIRED_UPSTREAM_SCOPES` 移除不会在令牌响应中回写的 `flexible-api` 元 scope，修复重启反复要求重登 |
| `ce80a12` | 2026-12-03 | 文档 | 更新中英文 README 记录文件备份开关与 OAuth scope 修复 |
| `dc4857b` | 2026-12-03 | 鉴权 | 新增 Cookie 交换失败指数退避重试与系统休眠唤醒后按挂钟时间重同步刷新定时器 |
| `fc245d7` | 2026-12-03 | 文档 | 更新中英文 README 记录唤醒重同步与 Cookie 退避重试 |
| `966b3d7` | 2026-12-03 | 版本发布 | 发布版本更新至 `v1.25.1-2`（修复 OAuth 作用域循环、Mini Chat 鉴权同步与唤醒/重试刷新） |
| `f87eb77` | 2026-12-03 | 用户脚本 | 新增默认关闭的自定义用户脚本注入与设置页基础控制 |
| `45b6873` | 2026-12-03 | CI | 在 `main` 分支预热 Go 与 Rust 发布缓存 |
| `e8b13b5` | 2026-12-03 | CI | 直接从检出源码构建手写测试标签 |
| `5676e02` | 2026-12-03 | 系统托盘 | 在 Linux 托盘菜单新增“打开开发者工具” |
| `e5d8101` | 2026-12-03 | 右键菜单 | 在页面右键菜单新增“检查元素”与“打开开发者工具” |
| `70f1c34` | 2026-12-03 | 开发脚本 | 缓存 `make dev` 已补丁的 app 包并修复离线 Go 依赖检查 |
| `9f9a63c` | 2026-12-03 | 脚本设置 | 新增独立“脚本”设置标签页、运行状态展示、代码预览与文件改动自动热重载 |
| `b4e5402` | 2026-12-03 | 构建性能 | 批量执行 `ast-grep` 补丁并降低 `.deb` 压缩耗时 |
| `ca67a15` | 2026-12-03 | 脚本 / 调试 / CDP | 新增内置脚本（`wide-chat.js`）、脚本国际化、开发者工具菜单总开关、Mini Chat 右键菜单与随机端口本地 CDP |
| `8f1e6a8` | 2026-12-03 | 脚本设置 / CDP | 明确 CDP 开启/关闭重启提示与启动参数覆盖提示 |
| `f371e85` | 2026-12-03 | 脚本 / 安全 | 内置脚本置顶并解耦自定义开关、新增弹窗源码查看器、安全模式、渲染崩溃保护与一键禁用全部脚本 |
| `ea67126` | 2026-12-03 | 文档 | 更新中英文 README 记录用户脚本、开发者工具/CDP 控制与构建改进 |
| `f393f09` | 2026-12-03 | 版本发布 | 发布版本更新至 `v1.25.1-3`（内置与自定义用户脚本、开发者工具/CDP 与脚本安全机制） |
| `a93b7cd` | 2026-12-03 | 内置脚本 | 新增内置对话导出脚本（`export-chat.js`） |
| `cbd7cc0` | 2026-12-03 | 内置脚本 | 新增内置自动允许操作脚本（`auto-allow-actions.js`） |
| `998e6d9` | 2026-12-04 | 内置脚本 | 修复导出脚本提取 `spark-thinking-steps` 思考步骤并在 JSON 导出中遵循 `includeMeta` |
| `2263afb` | 2026-12-04 | 内置脚本 | 将自动允许开关内联挂载到主窗口屏幕共享按钮旁 |
| `afa3bdc` | 2026-12-04 | 内置脚本 | 对齐自动允许开关字号排版至 Gemini `body-m` 规格 |
| `e2f5bc5` | 2026-12-04 | 内置脚本 | 将对话导出入口移至会话菜单并重设计导出弹窗 |
| `0763c4c` | 2026-12-04 | 内置脚本 | 打磨自动允许弹出面板样式以匹配 Gemini Lumi 菜单 |
| `64af075` | 2026-12-04 | 脚本设置 | 明确脚本按钮位置说明、支持列表描述自动换行并为源码查看器新增自动换行开关 |
| `e49b4b5` | 2026-12-04 | 版本发布 | 发布版本更新至 `v1.25.1-4` |
| `b4ebc50` | 2026-12-04 | 设置 UI | 将桌面端设置页扩展为占满主窗口的全页视图并放宽脚本列表与源码查看器尺寸 |
| `2d1678b` | 2026-12-04 | 系统托盘 | 在系统托盘菜单新增“重新加载 Gemini”操作 |
| `4920062` | 2026-12-04 | 文档 | 更新中英文 README 记录内置脚本、全页设置与托盘刷新操作 |
| `abecbdc` | 2026-12-04 | 版本发布 | 发布版本更新至 `v1.25.1-5`（全页设置布局、托盘重载与文档更新） |
| `2180c38` | 2026-12-04 | Tasks / 连接器 | 在相邻对话轮次之间保留活跃连接器会话 |
| `1262d90` | 2026-12-04 | Tasks / 连接器 | 增加按会话键延迟宽限、续轮交接与 `ConnectAck` 失败会话重试 |
| `1df0fde` | 2026-12-04 | 版本发布 | 发布版本更新至 `v1.25.1-6`（相邻轮次会话保留与 `ConnectAck` 重试） |
| `bce9c6b` | 2026-12-04 | Tasks / 性能 | 并行化 MCP 列举与只读工具批处理，并在轮次间保持 MCP 客户端常驻 |
| `3f4c243` | 2026-12-04 | 版本发布 | 发布版本更新至 `v1.25.1-7`（MCP 与只读工具并行化及客户端常驻） |
| `f81c128` | 2026-12-07 | 1.25.4 升级 | 升级至上游 `1.25.4`（离线登出清理、Go 会话中止与 `pendingPurge` 重试、STC 声音设置、设置页 ARIA 与 94 条补丁同步） |
| `b553bcc` | 2026-12-07 | 文档 | 更新中英文 README 记录上游 `1.25.4` 与 Tasks 改动 |
| `acb218b` | 2026-12-07 | 桌面窗口 | 禁用聚焦与显示时的 4 小时自动整页重载 |
| `f6998dc` | 2026-12-07 | 版本发布 | 发布版本更新至 `v1.25.4-2`（禁用 4 小时自动整页重载） |
| `333e5cc` | 2026-12-07 | 1.25.5 升级 | 升级至上游 `1.25.5` |
| `98ca85d` | 2026-12-07 | 性能 | 降低用户脚本与失焦窗口的 CPU/GPU 占用 |
| `29e81bb` | 2026-12-07 | 版本发布 | 发布版本更新至 `v1.25.5-2`（用户脚本与失焦窗口性能优化） |
| `76ab17b` | 2026-12-07 | 开发脚本 | 在 `make dev` 中新增连接器工具日志与实时日志尾随 |
| `5044405` | 2026-12-08 | 鉴权 | Cookie 交换允许区域性 Google ccTLD 域名 |
| `e0a609d` | 2026-12-08 | 1.26.0 升级 | 升级至上游 `1.26.0` |
| `3cafd35` | 2026-12-08 | 连接器 | 按会话 key 隔离代数，防止幽灵重连 |
| `c1e27dd` | 2026-12-08 | 打包 | 将上游 teamfood 基线对齐为 `1.25.6` |
| `4b21d06` | 2026-12-11 | 1.27.2 升级 | 升级至上游 `1.27.2` |
| `1f83647` | 2026-12-16 | 1.27.8 升级 | 升级至上游 `1.27.8` |
| `d68db96` | 2026-12-16 | 开发脚本 | 延迟 `will-quit` 重入并在 `make dev` 中等待应用退出 |
| `4591539` | 2026-12-16 | 内置脚本 | 新增主窗口与 Mini Chat 的内置 `default-tasks-mode.js` 脚本 |
| `7269fe5` | 2026-12-23 | 连接器 | 网页端提前发 `turn-complete` 后保持已连接会话存活（10 分钟宽限与在途工具保护） |
| `3f7aae6` | 2026-12-23 | 1.28.7 升级 | 升级至上游 `1.28.7`（窗口捕获权限开关、Mini Chat 过渡与回收、UDS 冲突退出码 64） |
| `5979fa6` | 2026-12-23 | 电脑控制 | 以纯 Go X11/Wayland 后端实现 Linux Computer Use（capability `492`） |
| `654a113` | 2026-12-23 | 电脑控制 | 聚焦已有窗口、过滤自身 PID、实时开关通知与 CUA 期间暂停失焦降帧 |
| `a41372d` | 2026-12-23 | 电脑控制 | 加固 X11/Wayland 坐标边界、策略、窗口匹配、按键与生命周期 |
| `f83f27f` | 2026-12-23 | 测试 | 同步 fire-and-forget `CUA_STOP` 后再校验回调计数 |
| `37b1442` | 2026-12-23 | 应用内指南 / 发布 | 新增更新说明与功能指南弹窗及双语 Release Notes 自动渲染 |
| `6c7c389` | 2026-12-23 | 内置脚本 | 新增 `@run-at document-start` 支持与内置 `task-thinking-level.js` 脚本 |
| `363227c` | 2026-12-23 | UI | 恢复左下角设置菜单中的桌面版设置入口并调整更新弹窗页签 |
| `bd7c5d0` | 2026-12-23 | 内置脚本 | `auto-allow-actions.js` 跳过远程计算机/云端沙箱授权卡片 |
| `fe8a818` | 2026-12-23 | 内置脚本 | `export-chat.js` 自动加载完整历史并新增 `continue-in-new-task.js` |
| `f853483` | 2026-12-23 | 内置脚本 | 加载完整历史时精确定位 `chat-history` 的 `infinite-scroller` |
| `e8235e1` | 2026-12-24 | 发布准备 | 准备 `v1.28.7-2` 更新说明、文档与完整 release tag 弹窗跟踪 |
| `e9f1e1a` | 2026-12-24 | 版本发布 | 发布版本更新至 `v1.28.7-2` |
| `c1c206e` | 2026-12-24 | 连接器 | 已建连长流重置时跳过 2 秒退避立即重连（PR #12） |
| `b49400f` | 2026-12-24 | 沙箱 | `bwrap` 绑定 Fedora/RHEL `/etc/pki` 与 `/etc/crypto-policies`（PR #4） |
| `17cd33a` | 2026-12-24 | 沙箱 | 支持 NixOS `bwrap` 只读绑定、`PATH` 过滤与证书白名单（PR #10） |
| `349981e` | 2026-12-24 | 原生 / AT-SPI | AT-SPI 插入查找真实 `EditableText` 焦点节点并放宽 BFS 上限至 2048（Issue #8） |
| `32f6bae` | 2026-12-24 | 内置脚本 | 新增内置 `focus-input-after-voice.js` 脚本并加固防误抢焦点与零回流（PR #14） |
| `c04ce2a` | 2026-12-24 | 桌面集成 | 支持 `GEMINI_DESKTOP_EXEC` 与非 FHS 开机自启回退（PR #10） |
| `1c764af` | 2026-12-24 | 鉴权 | OAuth 与 Cookie 刷新复用 `electron.net.fetch` 以遵循系统代理（PR #4） |
| `08a73b9` | 2026-12-24 | 渲染 / 桌面窗口 | 移除破坏 Angular `NgZone` 与动画的失焦限速注入（Issue #11） |
| `17a3a4f` | 2026-12-24 | 下载 | `will-download` 同步设置 `savePath` 修复 Wayland 静默取消（Issue #7） |
| `4e286fb` | 2026-12-24 | 设置 UI | 在「常规」设置新增关闭窗口时最小化到托盘开关（Issue #3） |
| `db73f65` | 2026-12-24 | Speak to Window | 遵循 `speakToWindowEnabled` 快捷键门控并使用 Wayland `data-control` 剪贴板回退（Issue #8） |
| `10403b6` | 2026-12-24 | Wayland 共享 | 复用持久化 ScreenCast Portal 流按需截帧，支持 Python 路径解析与 `desktopCapturer` 回退（PR #9） |
| `53c8e4a` | 2026-12-24 | 集成 / 文档 | 同步 `build.sh` 测试列表、`.SRCINFO`、功能指南与 README |
| `8c43c10` | 2026-12-24 | 发布准备 | 更新 README 变更记录并准备 `v1.28.7-3` 更新说明 |
| `51e77fb` | 2026-12-24 | 版本发布 | 发布版本更新至 `v1.28.7-3` |
| `a4c8658` | 2026-12-24 | 打包 | 在 `PKGBUILD` `optdepends` 中列出 `python` 以通过 `namcap` 检查 |
| `69f72a6` | 2026-12-28 | Wayland CUA | 组合 RemoteDesktop 会话中移除 `ScreenCast.SelectSources` 的 `persist_mode` 与 `restore_token`（PR #15） |
| `c3f98af` | 2026-12-28 | 构建 | 参数化 `scripts/build.sh` 支持 `x86_64` 与 `aarch64`（PR #17） |
| `41f70b7` | 2026-12-28 | CI / 发布 | 在 `release.yml` 中增加原生 `aarch64` 打包矩阵（PR #17） |
| `133455f` | 2026-12-28 | 连接器 | 将 Chromium 系统代理环境变量同步至 `gemini-connector`（PR #18） |
| `e5e94aa` | 2026-12-28 | 应用内指南 | 修复 `readState()` 缺少默认路径导致更新日志窗口每次启动都弹出的问题 |
| `ec97394` | 2026-12-28 | 发布准备 | 更新 README 变更记录并准备 `v1.28.7-4` 更新说明 |
| `2af18a3` | 2026-12-28 | 版本发布 | 发布版本更新至 `v1.28.7-4` |
| `b098cf8` | 2026-12-28 | 上游升级 | 跟进上游 `1.30.5`（补丁重适配、CUA 新工具、`userAlias` Cookie 校验、`getForegroundWindowBounds`） |
| `18bc260` | 2026-12-28 | 深度适配 | 实现纯 Go AT-SPI2/SoM（`read_screen`/`read_som`/`click_element`）、`type` 像素稳定化、Wayland MiniChat `plain` 形状与窄屏设置页等 1.30.5 深度修复与实测 |
| `0ea1c8f` | 2026-12-28 | 版本发布 | 更新 README 并准备 `v1.30.5-1` 更新说明与发布 |
| `45f3bb7` | 2026-12-29 | Wayland 窗口 | 窗口未获焦时跳过主视图与更新弹窗的 `webContents.focus()`，修复 KDE Wayland 切窗触发 `demandsAttention`（Issue #20 / PR #21） |
| `da1b75f` | 2026-12-29 | 连接器 | 拉起 `gemini-connector` 前同步解析 CLI、GNOME `gsettings` 与 KDE `kioslaverc` 桌面代理配置，消除启动竞态（PR #19） |
| `f1fa13e` | 2026-12-29 | 版本发布 | 发布版本更新至 `v1.30.5-2` |
| `906f138` | 2026-12-29 | 连接器 | 调整 `RegisterDevice` 心跳为 240s、HTTP/2 空闲超时为 5m、Ping 间隔为 310s，消除 `too_many_pings` 断连并保持在线状态与长连常热 |
| `1fbed6b` | 2026-12-29 | 版本发布 | 发布版本更新至 `v1.30.5-3` |
| `0d13e34` | 2026-12-30 | 内置脚本 | 新增「代码块智能自动折行」（`wrap-code-blocks.js`）内置脚本，默认对 Markdown 与纯文本代码块折行并支持右上角单块切换 |
| `a2229db` | 2026-12-31 | 上游升级 | 跟进上游 `1.31.1`（重适配 10 条主进程补丁、对齐 `LIVE_CUA_CONFIRM` / `LIVE_CUA_POINTER_READY` IPC 并准备 `v1.31.1-1` 更新说明） |
| `fba5fbb` | 2026-12-31 | 版本发布 | 发布版本更新至 `v1.31.1-1`（上游 `1.31.1` 适配与内置 `wrap-code-blocks.js` 脚本） |

</details>

## 许可证

本项目的 Linux 集成代码采用 [MIT 许可证](gemini-desktop-bin/LICENSE)。Google Gemini 桌面应用及其资源由 Google 提供，详见[上游软件声明](gemini-desktop-bin/UPSTREAM-NOTICE)和 [Google 服务条款](https://policies.google.com/terms)。
