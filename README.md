<p align="center">
  <img src="src-tauri/icons/icon.png" width="64" height="64" alt="">
</p>

<h1 align="center">Quill</h1>

<p align="center">
  在 Windows 上快速复制常用 Prompt，统一管理多个 AI 工具的 Skill。
</p>

<p align="center">
  <a href="https://github.com/GuJiaWen777/Quill/releases/latest"><strong>下载最新版</strong></a>
  &nbsp; · &nbsp; <a href="#快速复制">快速复制</a>
  &nbsp; · &nbsp; <a href="#管理-skill">管理 Skill</a>
  &nbsp; · &nbsp; <a href="docs/guide.md#安装版与迁移">迁移指南</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/quick-search-dark.png">
    <img src="docs/screenshots/quick-search.png" width="680" alt="Quill 快捷面板，收藏的 Prompt 排在前面，可按标题、正文或分类搜索">
  </picture>
</p>

## 下载与安装

Quill 支持 **Windows x64**，使用系统 WebView2。Prompt、设置和归档都保存在本机。

| [v1.3.0](https://github.com/GuJiaWen777/Quill/releases/tag/v1.3.0) | 如何启动 | 数据位置 |
| --- | --- | --- |
| [安装版 · EXE](https://github.com/GuJiaWen777/Quill/releases/download/v1.3.0/Quill-1.3.0-Setup-x64.exe) · 3.68 MiB | 运行安装程序，可设置开机自启。缺少 WebView2 时会联网下载。 | `%APPDATA%\AIBench Lite` |
| [便携版 · ZIP](https://github.com/GuJiaWen777/Quill/releases/download/v1.3.0/Quill-1.3.0-Portable-x64.zip) · 4.89 MiB | 完整解压到可写目录，运行 `quill.exe`。需要已安装 WebView2。 | 程序旁的 `data` 文件夹 |

从 v1.3.1 起，安装版数据保存在 `%APPDATA%\Quill`。首次启动会迁移 v1.3.0 和 AIBench Lite 使用的旧目录。便携版继续使用程序旁的 `data`。

**从 AIBench Lite 升级**时，首次需要手动下载。先从托盘退出旧版，再按[原版本的迁移步骤](docs/guide.md#从-aibench-lite-升级)操作。早期 Electron 版请使用[备份与恢复](docs/guide.md#从-electron-迁移)。

## 快速复制

1. 单击系统托盘里的羽毛图标，或按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> 打开快捷面板。
2. 输入关键词，用 <kbd>↑</kbd> <kbd>↓</kbd> 选择，按 <kbd>Enter</kbd> 复制。也可以直接单击一条 Prompt。
3. 回到聊天窗口或编辑器，按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴。

第一次打开时，可以用内置示例试试。关闭主窗口后，快捷面板仍可用。要修改快捷键，请打开「设置 → 桌面偏好」。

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

Quill 按目录名把同一个 Skill 的多个副本列在一行。例如，`code-review` 装在 Codex CLI、Claude Code 和 Cursor 中，一眼就能看到三份内容是否一致。也支持 Hermes、OpenClaw 和自定义目录。

![Skill 列表按目录名分组，显示安装平台以及一致、有差异和单平台状态](docs/screenshots/skills.png)

选择「只看差异」，展开一行即可比较两个平台上的文件。确认改动后，在编辑器中保存要保留的版本，再同步到其他副本。目录链接只读。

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

## 备份与更新

- 在「设置 → 备份与恢复」中**导出备份**，可选择包含已安装的 Skill。每日自动备份只保存 Prompt、配置和归档，保留最近 7 份。
- 在「设置 → 桌面偏好」中**检查更新**，手动下载对应版本。升级便携版时先退出程序，保留 `data` 文件夹，再将新 ZIP 解压到原目录。

## 本地开发

Quill 使用 Tauri 2、Rust、React 和 SQLite。需要 Node.js 22.18+、Rust stable、Windows x64 编译工具链和 WebView2。在仓库根目录运行以下命令。

```powershell
npm ci
npm run dev
```

测试与打包命令见[开发指南](docs/guide.md#开发)，后端模块见[代码结构](docs/guide.md#代码结构)。
