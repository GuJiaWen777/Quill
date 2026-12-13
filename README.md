# AIBench

本地 Agent Skill 与 Prompt 管理桌面工具。Windows x64 默认开发和构建入口已切换至 [AIBench Lite](lite/README.md)，使用 Tauri 2、系统 WebView2、React 和 SQLite。原 Electron 版仍可单独运行。

## Windows 快速开始

发布目录里的 `AIBench-Lite-1.2.0-Setup-x64.exe` 是轻量版安装包。首次安装时若缺少 WebView2，安装程序会联网获取运行时。Lite 可在设置中检查 GitHub 正式版，由你决定何时下载安装。

开发需要 Node.js 22.18+、Rust 和 Windows 编译工具链。只开发 Lite 时，在仓库根目录执行以下命令即可，无需安装 Electron 依赖。

```bash
npm ci --prefix lite
npm run dev
npm run build        # 构建本地安装包，输出到 release/
npm run test:lite    # Rust 数据库、归档和备份测试
npm run test:lite:e2e  # 构建后用隔离数据驱动 WebView2
```

Lite 数据目录为 `%APPDATA%/AIBench Lite/`。迁移时先从旧版设置导出备份，在 Lite 的设置中选择「从备份恢复」。两版共用已有的 Skill 目录，原机迁移通常无需再次写入已安装 Skill。详见[迁移和回退](lite/README.md)。

## 界面预览

![Skills 管理界面](docs/screenshots/skills.png)

![Prompts 收藏与个人列表](docs/screenshots/prompts.png)

![从 GitHub 安装 Skill](docs/screenshots/github-install.png)

![Prompt 编辑详情](docs/screenshots/prompt-editor.png)

![快速复制窗口](docs/screenshots/quick-search.png)

## 功能

- **Skills** 按目录名分组，侧栏按平台筛选并显示去重数量。展开一行可查看路径、打开目录、编辑或比较。安装菜单支持 GitHub、ZIP 和文件夹，也可以直接拖入文件。
- **多目录与链接** Lite 在设置中支持给每个平台添加目录。目录链接显示实际路径，链接入口只读，备份时仅打包普通目录。多个路径指向同一目录时显示「同一来源」。
- **副本对比与同步**：后台比较各 Framework 下同名 Skill 的文件内容，默认只列出差异。选中文本文件后加载预览，二进制文件和超过 2 MiB 的文件仍参与比较。同步使用磁盘上已保存的内容
- **GitHub 安装**：粘贴仓库或 `/tree/` 子目录链接，预览 `SKILL.md`、文件列表和脚本后再安装到指定 Framework；不执行下载内容
- **Prompts** 支持按标题、正文和分类搜索。点击标题编辑，点击行末的「复制」直接取用。空库会先展示六个示例，选择「使用模板」并保存后才写入个人库。支持分类、Markdown 导出和历史版本对比与恢复，每条保留 50 个版本。
- **长文本对比**：Skill 文件和 Prompt 历史版本支持折叠未改动行，展开后可分页查看全文
- **收藏和最近使用** 点击星标收藏个人 Prompt。快速复制优先显示收藏，同组内最近复制的排在前面。收藏和上次复制时间随数据库备份，不记录填写的变量。
- **快速复制** 单击系统托盘图标、点击顶栏的「快速复制」或按 `Ctrl+Shift+Space`（macOS 为 `Cmd+Shift+Space`）打开列表。点击条目或按回车复制，遇到 `{{变量}}` 时可先填写。按 Esc 或点击窗外收起。关闭主窗口后仍可用，右键托盘图标可以重开主窗口或退出。
- **桌面偏好** Lite 支持登录 Windows 后打开主窗口或静默驻留托盘，可以修改快速复制的全局快捷键。开机自启、每日备份和每天检查更新默认关闭。
- **批量导入** Lite 支持多选 Markdown 和 JSON 文件，确认预览后导入。标题与正文均相同的记录会跳过，同名不同正文会保留。
- **备份与恢复**：把 Prompt 数据库、设置与归档导出为单个 zip，可附带已安装 Skill；恢复前自动保存当前数据快照
- **健康检查**：只读扫描 Framework 路径、Skill 文件、归档记录和数据库，可一键修复安全问题
- **内置 Framework**：Codex CLI、Cursor、Claude Code、Hermes、OpenClaw；可添加 Custom Framework
- **设置**：Framework 路径、归档目录、导出目录、浅色 / 深色 / 跟随系统主题
- **自动更新**：仅 Electron 安装版从 GitHub Releases 检查并下载更新

## 代码结构

| 目录 | 职责 |
| --- | --- |
| `src/renderer/` | 两个版本共用的 React 界面 |
| `src/shared/` | 类型、IPC 契约、共用的渲染层接口和 GitHub 地址解析 |
| `lite/main.ts` | Tauri 调用、窗口控制、桌面偏好和文件拖放 |
| `lite/src-tauri/src/` | Windows 原生功能、SQLite、Skill 文件和备份 |
| `src/main/`、`src/preload/` | Electron 主进程和预载脚本 |
| `tests/`、`lite/smoke.test.mjs` | Node 单元测试、Electron 和 WebView2 端到端测试 |

两端通过 `src/shared/bridge.ts` 创建 `window.aibench`。修改共用操作时，先核对 `src/shared/ipc.ts` 和 `src/shared/types.ts`，再同步两端的处理函数。Lite 专用通道定义在 `lite/main.ts`。

## Electron 兼容版

Electron 35 · React 19 · TypeScript · electron-vite · Tailwind CSS · `node:sqlite`

### 开发

```bash
npm ci
npm run electron:dev
npm test          # 单元测试（Node 内置 test runner）
npm run test:e2e  # 端到端冒烟测试：先构建，再用 Playwright 驱动真实 Electron
npm run typecheck
```

e2e 测试通过 `AIBENCH_USER_DATA` 指向临时目录，不会读写真实的 `%APPDATA%/AIBench/` 和已安装 Skill。

Electron 依赖自带安装流程。仅在需要手动重新下载和解压 Electron 时运行 `npm run install:electron`。

### 维护约定

- 数据库 schema 版本记录在 `PRAGMA user_version`，升级逻辑在 `src/main/db-migrations.ts`。新增表或字段时追加迁移，不要修改已经发布的迁移。
- 备份压缩（`backup-worker.ts`，通过 electron-vite 的 `?nodeWorker` 打包）在 worker 线程执行，避免大目录拖慢主进程；主进程只负责导出数据库快照和汇总 manifest。

### 构建

```bash
npm run electron:build
npm run electron:preview
```

### Electron 发布

```bash
npm run electron:release          # 本地打包，不上传
npm run electron:release:publish  # 打包并上传到 GitHub Releases（需要 GH_TOKEN）
```

Windows 产物输出到 `release/`，包括安装包、便携版和 zip 包。

自动更新读取 `package.json` 中的 `build.publish`（GitHub Releases）。安装版启动 10 秒后在后台检查，下载完成后弹出系统通知，退出时安装；开发模式、便携版和 `AIBENCH_DISABLE_UPDATES=1` 不检查更新。

代码签名：未配置证书时产物未签名，Windows SmartScreen 会提示。设置 `CSC_LINK`（.pfx 路径）和 `CSC_KEY_PASSWORD` 后 electron-builder 会自动签名安装包与更新包。

数据目录默认：`%APPDATA%/AIBench/`

Codex CLI 默认使用 `~/.agents/skills/`。Lite 会在首次识别标准 Codex 布局时补充已有的 `~/.codex/skills/`。

## 后续方向

后续功能与工程改进记录在 [TODO.md](TODO.md)，按投入产出排序，目前包括跨 Framework 同步中心、Skill 体检、Prompt 目录与 Git 同步和备份改进。
