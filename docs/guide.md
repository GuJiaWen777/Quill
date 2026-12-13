# Quill

Windows x64 桌面版，使用 Tauri 2、Rust、SQLite 和系统 WebView2。安装包只携带应用和加载器。电脑缺少 WebView2 时，安装程序会联网获取运行时。

## 便携版

解压 `release/Quill-1.3.1-Portable-x64.zip` 后运行 `quill.exe`。需要可写目录及系统 WebView2 运行时。保留同目录的 `portable.txt` 和随附的 DLL，程序启动时通过该标记启用便携模式。设置中的「桌面偏好」会显示便携版，开机自启不可用。

- Prompt、设置、默认归档、默认导出、自动备份和 WebView2 数据保存在程序旁的 `data/` 文件夹。安装版和便携版各自保存数据，可以通过备份迁移。
- 移动前从托盘退出并复制整个文件夹。切换 Windows 用户后，内置 Skill 默认路径会随用户目录调整。外部的 Skill 和自定义外部目录需要单独迁移。
- 升级前退出应用，解压新 ZIP 覆盖程序文件，保留 `data/`。便携版检查更新时只匹配正式发布的 `-Portable-x64.zip`，安装版只匹配 `-Setup-x64.exe`。

## 安装版与迁移

运行 `release/Quill-1.3.1-Setup-x64.exe`。单击托盘图标、点击顶栏「快速复制」、按 `Ctrl+Shift+Space` 或执行 `quill.exe --quick`，都可以打开 Prompt 列表。点击条目或按回车复制，含变量时先填写。复制成功、失焦或按 Esc 时释放窗口。关闭主窗口后，右键托盘图标选择「打开 Quill」或再次启动程序可以重开，托盘菜单也可以彻底退出。

Quill 使用 `%APPDATA%/Quill/` 保存数据库 `quill.db`、配置和归档。WebView2 使用自己的本地缓存目录。Quill 不会自动导入 Electron 版数据库。两版共用已有 Skill 目录，对已安装 Skill 的编辑、同步和归档都会影响磁盘上的文件。

主窗口的标题栏支持拖动、双击最大化和还原。左上角按钮可收起侧栏。Skills 按目录名分组，展开后可选择具体副本。选择「只看差异」可检查内容不同的副本。「同步到全部差异副本」只更新已存在、内容不同且可写的目标。

在「设置 → Framework 路径」为平台添加目录后保存即可。默认 Codex 布局会额外识别已有的 `~/.codex/skills`。链接入口只读，归档和备份不跟随链接。若实际来源不在其他已配置的目录里，需要单独备份来源文件。

在个人 Prompt 左侧点击星标即可收藏。快捷面板优先显示收藏，再按上次复制时间排序。只有成功复制才会记入最近使用。

### 从 Quill v1.3.0 升级

先从托盘退出旧版，再安装新版或解压便携包。安装版首次启动时会把 `%APPDATA%\AIBench Lite` 迁移到 `%APPDATA%\Quill`，同步调整目录内的归档、导出和 Skill 路径。外部目录保持原位。若新目录已有 Quill 数据库，程序将使用它，不会合并或覆盖两份数据。

便携版仍使用程序旁的 `data`。两种版本都会将旧的 `aibench.db` 改名为 `quill.db`，仍能恢复旧版 ZIP 备份。迁移完成后请使用新版程序，以免旧版在原位置创建空数据库。

### 从 AIBench Lite 升级

旧版的更新检查只识别以 `AIBench-Lite-` 开头的文件。首次切换请手动获取 Quill，从托盘退出旧版，再按原来的使用方式升级。

- **安装版** Windows 会将两个名称列为不同应用。先卸载 AIBench Lite，保留应用数据，再安装 Quill。首次启动会按上面的步骤迁移数据。原先启用了开机自启的用户需要在「设置 → 桌面偏好」中重新开启。
- **便携版** 将新版解压到原目录，保留 `data/`，以后启动 `quill.exe`。旧的 `aibench-lite.exe` 可移除。

Quill 会识别旧版自动备份，并将新旧文件一起计入最近 7 份。后续可在 Quill 内检查更新，安装包需手动安装，目前未签名。

### 从 Electron 迁移

1. 在 Electron 版的「设置 → 备份与恢复」中导出备份，然后从托盘退出旧版，释放全局快捷键。
2. 在 Quill 的「设置 → 备份与恢复」中选择旧版 zip，核对 Prompt、分类、历史版本和归档数量。原机迁移可取消「恢复已安装 Skill」。
3. 恢复设置时沿用当前 Quill 归档目录，避免覆盖原应用归档。若选择恢复 Skill，文件会写到恢复开始前配置的 Framework 目录，默认跳过已存在的副本。恢复前的数据快照保留在 `restore-safety/`。
4. 回退时从托盘退出 Quill，打开旧版即可继续使用原数据库。两份数据库互相独立，切换前先备份新增内容。

## 桌面偏好

在「设置 → 桌面偏好」中打开需要的功能。开机自启、每日自动备份和每天检查更新默认关闭。

- 开机自启可选择登录 Windows 后打开主窗口或静默驻留托盘。也可以执行 `quill.exe --silent`。设置 `QUILL_USER_DATA` 的隔离实例不会修改 Windows 启动项。
- 点击快捷键，按住 Ctrl 或 Alt，再按字母、数字、空格或 F1–F12，可同时按 Shift。Esc 取消。新组合键被占用时保留原设置。
- 自动备份在开启时、启动时和运行期间每半小时检查一次，每个本地日期最多生成一份。点击「打开目录」可查看 `auto-backups/` 中最近 7 份自动备份。备份包含 Prompt 数据库、应用配置和归档。备份已安装的 Skill 请使用手动备份。桌面偏好保存在本机 `desktop.json`，不随备份恢复。
- 可手动检查更新或启用每天检查，仅提示 GitHub 正式发布中版本更高的对应版本，不会自动安装。

## 批量导入 Prompt

在「Prompts → 导入」中多选 UTF-8 编码的 Markdown 或 JSON 文件。每批最多 1000 条、合计 10 MiB。先预览再确认，标题与正文都相同才跳过。整批写入失败时数据库会回滚。

每个 Markdown 文件导入一条，优先读取 YAML 文件头的 `title` 和 `tags`。缺少标题时使用首行一级标题或文件名。JSON 支持单个对象、数组或 `{"prompts": [...]}`。以下示例可保存为 JSON 文件导入。

```json
[{"title":"会议纪要","body":"请整理以下内容的讨论要点和待办事项。","tags":["工作"]}]
```

## 开发

在仓库根目录运行。需要 Node.js 22.18+、Rust stable、Windows x64 编译环境和 WebView2。可使用 MSVC 或 MinGW-w64。GNU 工具链还需要 GCC 编译内置 SQLite。构建脚本也能识别 `.tools/` 下的本地 Cargo 和 rustup。

```powershell
npm ci
npm run dev
npm run build
npm run preview
npm test
npm run test:e2e
```

`dev` 编译并运行本地应用，修改源码后需重新运行。首次编译会下载 Rust 依赖和 NSIS 打包工具。`build` 和 `release` 生成 Windows 安装包和便携 ZIP，不上传。仅构建便携版可用 `npm run portable`，然后运行 `npm run test:portable` 验证。打包 ZIP 使用 Windows 自带的 `tar.exe`。构建后 `preview` 可直接运行。`npm run test:e2e` 使用临时用户目录和独立实例，不需要退出正在使用的 Quill。可设置 `QUILL_TEST_EXE` 指向另一个待测程序。

## 代码结构

前端入口 [src/tauri.ts](../src/tauri.ts) 将原生命令提供给 React 界面。构建脚本位于 [scripts/desktop.mjs](../scripts/desktop.mjs)，Rust 代码集中在 `src-tauri/src/`。

| 模块 | 职责 |
| --- | --- |
| `main.rs`、`desktop.rs` | 命令调度、窗口、托盘、目录监听、桌面偏好和定时任务 |
| `data.rs`、`schema.sql` | 配置读写、SQLite 初始化和版本检查。兼容 Electron 数据库版本 1，拒绝写入更高版本 |
| `prompts.rs`、`imports.rs` | Prompt 增删改查、分类、历史版本、导入导出 |
| `skills.rs`、`health.rs` | Skill 安装、比较、同步、归档和健康检查 |
| `marketplace.rs` | 从 GitHub 下载、预览和安装 Skill |
| `backup.rs`、`zip_extract.rs` | 手动和自动备份、恢复，以及备份与 Skill 安装共用的 ZIP 解压逻辑 |

单独运行前端工具函数或 Rust 测试可使用 `npm run test:unit` 和 `npm run test:rust`。旧版数据库样本位于 `tests/fixtures/legacy-v1.sql`，用于检查升级后仍能读取已有数据。
