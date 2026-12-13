# Quill

<img src="docs/brand/quill.png" width="88" alt="Quill 孔雀青羽毛图标">

本地管理 Agent Skill 和个人 Prompt 的 Windows x64 桌面工具。使用 Tauri 2、系统 WebView2、React 和 SQLite。

## 快速开始

从 [GitHub Releases](https://github.com/GuJiaWen777/Quill/releases/latest) 下载最新版，或在本地构建后打开 `release/` 目录。

- **便携版** 完整解压 `Quill-1.3.0-Portable-x64.zip` 到可写目录，保留 `portable.txt` 和随附的 DLL，双击 `quill.exe`。数据在同目录的 `data/` 中。需要系统已安装 WebView2。
- **安装版** 运行 `Quill-1.3.0-Setup-x64.exe`。缺少 WebView2 时会联网获取运行时，数据保存在 `%APPDATA%/AIBench Lite/`。

单击托盘图标或按 `Ctrl+Shift+Space` 打开 Prompt 列表，选择一条即可复制。关闭主窗口后仍可使用托盘。右键托盘图标可以重新打开主窗口或退出。

AIBench Lite 已更名为 Quill。首次升级需手动获取对应版本，保留原数据即可。安装版、便携版和早期 Electron 版的升级步骤见[迁移指南](lite/README.md#从-aibench-lite-升级)。

## 开发与测试

需要 Node.js 22.18+、Rust stable、Windows x64 编译工具链和 WebView2。所有命令均在仓库根目录执行。

```powershell
npm ci
npm run dev        # 编译并运行
npm test           # TypeScript 工具函数和 Rust 后端测试
npm run build      # 类型检查并生成安装包和便携 ZIP
npm run portable   # 只生成便携 ZIP
npm run test:e2e   # 使用已构建的程序和隔离数据运行 WebView2 测试
npm run test:portable  # 解压便携包，移动目录后再次启动并验证数据
```

## 界面预览

以下截图来自更名前的版本。

![Skills 管理界面](docs/screenshots/skills.png)

![Prompts 收藏与个人列表](docs/screenshots/prompts.png)

![从 GitHub 安装 Skill](docs/screenshots/github-install.png)

![Prompt 编辑详情](docs/screenshots/prompt-editor.png)

![快速复制窗口](docs/screenshots/quick-search.png)

## 功能

- **Skills** 按目录名分组，侧栏按平台筛选并显示去重数量。展开一行可查看路径、打开目录、编辑或比较。安装菜单支持 GitHub、ZIP 和文件夹，也可以直接拖入文件。
- **多目录与链接** 在设置中支持给每个平台添加目录。目录链接显示实际路径，链接入口只读，备份时仅打包普通目录。多个路径指向同一目录时显示「同一来源」。
- **副本对比与同步** 后台比较各 Framework 下同名 Skill 的文件内容，默认只列出差异。选中文本文件后加载预览，二进制文件和超过 2 MiB 的文件仍参与比较。同步使用磁盘上已保存的内容。
- **GitHub 安装** 粘贴仓库或 `/tree/` 子目录链接，预览 `SKILL.md`、文件列表和脚本后再安装到指定 Framework。应用不会执行下载内容。
- **Prompts** 支持按标题、正文和分类搜索。点击标题编辑，点击行末的「复制」直接取用。空库会先展示六个示例，选择「使用模板」并保存后才写入个人库。支持分类、Markdown 导出和历史版本对比与恢复，每条保留 50 个版本。
- **长文本对比** Skill 文件和 Prompt 历史版本支持折叠未改动行，展开后可分页查看全文。
- **收藏和最近使用** 点击星标收藏个人 Prompt。快速复制优先显示收藏，同组内最近复制的排在前面。收藏和上次复制时间随数据库备份，不记录填写的变量。
- **快速复制** 单击系统托盘图标、点击顶栏的「快速复制」或按 `Ctrl+Shift+Space` 打开列表。点击条目或按回车复制，遇到 `{{变量}}` 时可先填写。按 Esc 或点击窗外收起。关闭主窗口后仍可用，右键托盘图标可以重开主窗口或退出。
- **桌面偏好** 支持登录 Windows 后打开主窗口或静默驻留托盘，可以修改快速复制的全局快捷键。开机自启、每日备份和每天检查更新默认关闭。
- **批量导入** 支持多选 Markdown 和 JSON 文件，确认预览后导入。标题与正文均相同的记录会跳过，同名不同正文会保留。
- **备份与恢复** 把 Prompt 数据库、设置与归档导出为单个 zip，可附带已安装 Skill。恢复前自动保存当前数据快照。
- **健康检查** 只读扫描 Framework 路径、Skill 文件、归档记录和数据库，可修复部分问题。
- **内置 Framework** Codex CLI、Cursor、Claude Code、Hermes、OpenClaw，也可添加自定义 Framework。
- **设置** Framework 路径、归档目录、导出目录、浅色 / 深色 / 跟随系统主题。
- **版本更新** 从 GitHub 检查对应的 Quill 正式版，由你决定何时下载和安装。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `src/renderer/src/` | React 主窗口、快捷面板和设置界面 |
| `src/tauri.ts` | Tauri 调用、事件订阅、窗口控制和文件拖放 |
| `src/shared/` | 类型、命令契约、GitHub 地址解析和文本处理 |
| `lite/src-tauri/src/` | Rust 原生功能、SQLite、Skill 文件和备份 |
| `lite/tools.mjs` | 编译、测试和 Windows 打包 |
| `tests/` | Node 单元测试、旧版数据库样本和 WebView2 端到端测试 |

修改命令时，同步检查 `src/shared/ipc.ts`、`src/tauri.ts` 和 Rust 处理函数。后端模块说明见[开发文档](lite/README.md#代码结构)，后续计划见 [TODO.md](TODO.md)。
