<p align="center">
  <img src="src-tauri/icons/icon.png" width="64" height="64" alt="">
</p>

<h1 align="center">Quill</h1>

<p align="center">
  在 Windows 上管理多个 AI 工具的 Skill，按需更新、保存版本、换机恢复，也能快速复制常用 Prompt。
</p>

<p align="center">
  <a href="https://github.com/GuJiaWen777/Quill/releases/latest"><strong>下载最新版</strong></a>
  &nbsp; · &nbsp; <a href="#管理平台与目录">平台管理</a>
  &nbsp; · &nbsp; <a href="#快速复制">快速复制</a>
  &nbsp; · &nbsp; <a href="#管理-skill">管理 Skill</a>
  &nbsp; · &nbsp; <a href="#skill-版本库与换机">版本库与换机</a>
  &nbsp; · &nbsp; <a href="docs/guide.md">使用指南</a>
  &nbsp; · &nbsp; <a href="README.en.md">English</a>
  &nbsp; · &nbsp; <a href="LICENSE">MIT</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/quick-search-dark.png">
    <img src="docs/screenshots/quick-search.png" width="680" alt="Quill 快捷面板，收藏的 Prompt 排在前面，可按标题、正文或分类搜索">
  </picture>
</p>

## 下载与安装

**[Quill v1.10.0 正式版](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0) · Windows x64**　日常使用推荐安装版。想先试用或随身携带数据，可选便携版。两种版本都能离线保存 Skill 版本，无需安装 Git 或登录 GitHub。

| 下载 | 如何启动 | 默认数据位置 |
| --- | --- | --- |
| [安装版 · EXE](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Setup-x64.exe) · 4.37 MiB | 运行安装程序，可设置开机自启。缺少 WebView2 时会联网下载。 | `%APPDATA%\Quill` |
| [便携版 · ZIP](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Portable-x64.zip) · 5.77 MiB | 完整解压到可写目录，运行 `quill.exe`。需要已安装 WebView2。 | 程序旁的 `data` 文件夹 |

[下载校验](docs/guide.md#下载与校验) · [安装与升级](docs/guide.md#安装版与迁移) · [便携版迁移](docs/guide.md#便携版)

**从 v1.8.x 或 v1.9.0 升级**时，先保存编辑内容，再从托盘退出 Quill。安装版沿用原目录，便携版覆盖程序文件时保留 `data/`。原有平台、排序与路径会保留，界面默认延续简体中文。

**从 Quill v1.3.0 升级**时，先从托盘退出旧版。安装版首次启动会迁移旧数据目录，便携版请保留 `data` 文件夹。详见[升级与迁移](docs/guide.md#从-quill-v130-升级)。

**从 AIBench Lite 升级**时，首次需要手动下载。先从托盘退出旧版，再按[原版本的迁移步骤](docs/guide.md#从-aibench-lite-升级)操作。早期 Electron 版请使用[备份与恢复](docs/guide.md#从-electron-迁移)。

## v1.10.0 新功能

- 在「外观与语言」选择跟随系统、简体中文或 English。旧配置保留中文，切换界面语言不会改动 Prompt、Skill 或自定义名称。
- 在「常规」选择关闭主窗口后保留托盘、退出或每次询问。「快捷键」支持录制和恢复默认组合。
- 在「备份与恢复」中设置自动备份保留份数，范围为 1–365 份。下次自动备份成功后才会按新上限清理旧备份。
- 在「存储与数据」查看各类数据占用，按需清理 WebView2 磁盘缓存。在「关于 Quill」查看帮助、复制诊断信息或打开安装版卸载向导。
- 偏好即时生效。平台和目录单独保存，离开前会提示未保存的改动。[了解备份、重置与卸载范围](docs/guide.md#桌面偏好)

![Quill 设置页，示例使用隔离配置和自定义快捷键](docs/screenshots/settings-zh.png)

## 管理平台与目录

在「设置 → 平台与目录」中启用常用工具，拖动左侧手柄排序，点「保存设置」。Quill 内置 Cursor、Claude Code、Codex CLI、Pi、Hermes 和 OpenClaw，也可以添加自定义平台。

![Quill 平台与目录设置，展开的 Codex CLI 包含共享目录和专属目录，Pi 也在使用共享目录](docs/screenshots/platforms.png)

- **一个平台，多个目录**。展开 Codex CLI 即可查看共享目录以及已识别的 `~/.codex/skills`。侧栏只显示一个 Codex CLI。
- **多个平台，共用目录**。例如 Pi 和 Codex CLI 都能看到 `~/.agents/skills`。Quill 只扫描这个目录一次，对里面文件的修改会影响两个平台。
- **暂时不用某个平台**。关闭开关即可隐藏侧栏入口并停止扫描专属目录，保留文件和配置。共享目录仍供其他已启用的平台使用。

详见[平台设置、目录与计数规则](docs/guide.md#管理平台与目录)。

## 快速复制

1. 单击系统托盘里的羽毛图标，或按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> 打开快捷面板。
2. 输入关键词，用 <kbd>↑</kbd> <kbd>↓</kbd> 选择，按 <kbd>Enter</kbd> 复制。也可以直接单击一条 Prompt。
3. 回到聊天窗口或编辑器，按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴。

第一次打开时，可以用内置示例试试。默认关闭主窗口后，快捷面板仍可用。要修改快捷键，请打开「设置 → 快捷键」。

### 把常用 Prompt 存成模板

在「Prompts → 新建 Prompt」中，用双花括号标出每次会变化的内容。比如把下面这段保存为「写一份发布说明」。

```text
为{{产品}} {{版本}} 撰写一份面向{{读者}}的更新说明。
根据提交记录概括本次更新的影响，分别列出新增功能、改进和修复。
如果升级需要手动操作，请写清楚具体步骤。
```

下次选中它时，Quill 会先让你填写三个变量。按回车即可复制填好的正文，原模板保持不变。

<p align="center">
  <img src="docs/screenshots/quick-fill.png" width="560" alt="在快捷面板填写产品、版本和读者，按回车复制发布说明模板">
</p>

<details>
<summary>查看 Prompt 列表、分类和编辑器</summary>

点击星标收藏常用 Prompt。快捷面板会把收藏放在前面，同组内最近复制的排在前面。已有模板可从 [Markdown 或 JSON 批量导入](docs/guide.md#批量导入-prompt)。

![Prompt 列表中的收藏、最近使用、分类和复制入口](docs/screenshots/prompts.png)

点击标题编辑正文和分类。每条 Prompt 最多保留 50 个历史版本，可在「历史」中对比和恢复。

![编辑发布说明模板，左侧自动列出正文中的三个占位符](docs/screenshots/prompt-editor.png)

</details>

## 管理 Skill

Quill 按目录名把同一个 Skill 的多个副本列在一行。例如，`code-review` 装在 Codex CLI、Claude Code 和 Cursor 中，一眼就能看到三份内容是否一致。

![Skill 列表按目录名分组，显示安装平台以及一致、有差异和单平台状态](docs/screenshots/skills.png)

在「Skills → 上游更新」中批量检查已绑定的 GitHub 公开来源。逐文件核对差异后，勾选需要更新的副本。Quill 会先归档旧版，跳过本地有修改的副本。点「保存本次更新」可将成功项写入当前方案，其他副本沿用上次保存的内容。详见[检查 Skill 上游更新](docs/guide.md#检查-skill-上游更新)。

选择「只看差异」，展开一行即可比较两个平台上的文件。默认忽略仅有换行符差异的副本。确认某些差异是为不同平台保留的配置后，点「确认平台适配」即可从差异列表隐藏这组副本。文件变化后，Quill 会重新判断。

看到「SKILL.md 解析失败」时，展开副本可定位出错的行列。对于可安全修复的 YAML 文件头，Quill 提供「一键修复」并先归档原件。详见[比较与修复 Skill](docs/guide.md#比较与修复-skill)。

<details>
<summary>查看同一份 Skill 在两个平台上的差异</summary>

图中的 `code-review` 在 Claude Code 下多了一个 `tests.md` 文件，`SKILL.md` 里的检查范围也有变化。

![对比 Codex CLI 和 Claude Code 中的 code-review，逐行显示新增和删除的内容](docs/screenshots/skill-diff.png)

</details>

<details>
<summary>从 GitHub、ZIP 或本地文件夹安装 Skill</summary>

在「Skills → 安装」中选择来源。从 GitHub 安装时，粘贴仓库地址或子目录链接，点击「获取预览」。展开「查看内容和文件」检查 `SKILL.md` 和文件清单，勾选目标平台后再安装。Quill 在安装时不会执行下载的脚本。

![从 GitHub 子目录预览 frontend-design 并选择安装到 Codex CLI](docs/screenshots/github-install.png)

</details>

## Skill 版本库与换机

首次打开「Skills」时，可以选择「本地备份」「导入已有仓库」或「从 GitHub 恢复」。跳过引导后，随时可以从「版本库」进入。

![Quill 版本库中，日常工作方案已保存 9 个副本，另有两项本地修改待保存](docs/screenshots/library.png)

| 想做什么 | 操作 |
| --- | --- |
| 保存当前环境 | 在「本地方案」勾选副本，点「保存版本」。开启「自动收录」后，每分钟检查当前方案，只在本地保存。 |
| 导入已有仓库 | 选择[导入仓库](docs/guide.md#导入已有仓库)，核对来源和目标，导入独立方案。原仓库和已安装文件保持原样。 |
| 回滚或换机 | 在旧设备上确认推送。在新设备上拉取方案，然后从「版本历史」预览恢复。默认只勾选缺失项。 |

[GitHub 私有同步](docs/guide.md#版本库与换机)需要 Git for Windows，可使用随附的 Git 凭据管理器或 GitHub CLI。每次推送都会包含该方案的**完整历史**，包括后来移除的文件。首次推送前请检查是否含凭据和个人信息。

## 备份与更新

- Skill 版本历史单独保存在本机，常规 ZIP 备份不含这部分历史。离线换机请按[版本库与换机](docs/guide.md#版本库与换机)复制版本库和方案配置。
- 在「设置 → 备份与恢复」中**导出备份**，可选择包含已启用目录中的 Skill。每日自动备份只保存 Prompt、配置和归档，默认保留最近 7 份，可改为 1–365 份。
- 在「设置 → 关于 Quill」中**检查更新**，手动下载对应版本。升级便携版时先退出程序，保留 `data` 文件夹，再将新 ZIP 解压到原目录。

## 许可、隐私与安全

Quill 的项目代码采用 [MIT 许可证](LICENSE)。第三方依赖沿用各自的许可，见 [Git 组件声明](src-tauri/GIT-NOTICES.txt)。使用本地功能无需账号。联网检查、备份与私有仓库同步的数据范围见[隐私说明](PRIVACY.md)。安全问题请使用[私密反馈渠道](SECURITY.md)。

### Code signing policy

v1.10.0 尚未进行 Windows 代码签名，可对照[当时发布的 SHA-256](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0)。后续 [Windows 自动构建](https://github.com/GuJiaWen777/Quill/actions/workflows/windows.yml)提供校验清单，主分支和版本标签构建另有 GitHub 来源证明。[校验步骤](docs/release.md) · [签名申请准备与计划](docs/signpath.md#code-signing-policy)

## 本地开发

Quill 使用 Tauri 2、Rust、React 和 SQLite。需要 Node.js 22.18+、Rust stable、Windows x64 编译工具链和 WebView2。在仓库根目录运行以下命令。

```powershell
npm ci
npm run dev
```

运行 `npm run build` 在 `release/` 生成安装版、便携版和 `SHA256SUMS.txt`。运行 `node scripts/release.mjs verify` 检查两个包的摘要。测试与打包命令见[开发指南](docs/guide.md#开发)，后端模块见[代码结构](docs/guide.md#代码结构)。
