# Quill 隐私说明 · Privacy notice

[English](#english) · [安全反馈 / Report a vulnerability](SECURITY.md)

## 中文

Quill 是在 Windows 上管理 Skill 和 Prompt 的桌面应用。使用本地功能无需注册。Quill 没有自建的用户数据服务器，应用中未集成广告、使用统计或自动崩溃上报。

### 哪些数据留在设备上

- 安装版默认将数据保存在 `%APPDATA%\Quill`，便携版使用程序旁的 `data\`。用户选择的外部目录可以在这些位置之外。
- 本地数据包括 Prompt 与修订记录、分类、收藏和使用时间，平台路径、上游来源、偏好、归档、备份，以及已保存的 Skill 版本。连接版本库时，本地还会记录仓库地址、账号名和同步状态。
- Quill 扫描和监听已启用的 Skill 目录。启用自动收录后，新发现的副本也可能写入当前方案的本地历史。停用平台不会删除磁盘文件。
- 复制操作将所选文本或诊断摘要写入系统剪贴板。其他软件、剪贴板历史或系统同步设置可能影响其可见范围。诊断摘要包含应用版本、运行环境和部分偏好状态，需由你决定是否分享。

### 何时联网

| 操作 | 接收方及内容 |
| --- | --- |
| 手动检查 Quill 更新，或启用默认关闭的每日检查 | 访问 GitHub 的 Quill 发布列表。版本比较在本地完成。 |
| 从 GitHub 安装或检查、获取 Skill 更新 | 根据所选仓库和引用从 GitHub 下载归档，在本地比较文件。 |
| 登录、检查私有仓库、拉取或推送 | GitHub CLI 或 Git 凭据管理器处理授权。Quill 后端使用授权访问 GitHub，应用配置和方案不保存访问令牌。检查连接可读取远端历史。 |
| 确认推送 | 将选定方案的完整已保存历史发到指定的 GitHub 私有仓库，包含 Skill 文件、版本说明、来源元数据和后来移除的文件。Prompt 数据库不在方案中。 |
| 打开外部链接、安装缺失的 WebView2 | 默认浏览器访问相应站点。安装程序可能从 Microsoft 下载运行时。 |

网络服务可能收到 IP 地址、请求路径及客户端信息。Windows、WebView2、Git、浏览器和所选的云同步目录有各自的数据处理方式。参阅 [GitHub 隐私声明](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)与 [Microsoft 隐私声明](https://privacy.microsoft.com/privacystatement)。

### 如何控制和清理

可关闭每日检查、自动备份与自动收录，或断开仓库关联。断开关联不会删除远端历史或撤销外部工具的授权。推送前请检查完整历史及文件中的凭据。备份和本地版本库可能含有敏感文本，请妥善保存。

自动备份默认关闭。启用后默认保留 7 份，可选 1–365 份，新备份成功后轮换。清理缓存只处理 WebView2 磁盘缓存。重置偏好会保留内容。若需彻底清理，先退出应用，再分别处理本地数据、外部目录、导出、备份和远端副本。涉及个人数据的安全问题请通过[私密渠道](SECURITY.md)报告。

## English

Quill manages skills and prompts on Windows. Local features need no account. Quill operates no user data server and includes no ads, usage analytics or automatic crash reporting.

### On your device

Installed copies use `%APPDATA%\Quill` by default. Portable copies use `data\` next to the executable. Custom folders can be elsewhere. Records include prompts, revisions, categories, favorites, usage times, folder paths, sources, settings, archives, backups and local skill history. Connected profiles also store the repository address, account name and sync status.

Quill scans and watches enabled folders. Optional automatic capture may save newly discovered skills to local history. Disabling a platform keeps files on disk. Copy commands write selected text or a diagnostic summary to the system clipboard. Other apps, clipboard history and system sync settings may affect access. Diagnostics contain the version, runtime and selected preference flags. You decide whether to share them.

### Network activity

- Manual update checks and optional daily checks request Quill releases from GitHub. Version comparison happens locally. Daily checks are off by default.
- Installing or checking public skills downloads GitHub archives for the selected repositories and references. Comparison happens locally.
- GitHub CLI or Git Credential Manager handles sign-in. The backend uses that authorization to check or sync a private repository. Access tokens are excluded from app configuration and profiles. A connection check can read remote history.
- A confirmed push sends the saved profile history to the selected private GitHub repository, including skill files, version messages, source metadata and previously removed files. The prompt database is excluded. Review the entire history for sensitive content.
- External links open in your browser. Setup may download a missing WebView2 runtime from Microsoft. Services may receive IP addresses, request paths and client information.

Windows, WebView2, Git, browsers and cloud-synced folders have their own data handling. See the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) and [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement).

### Controls and retention

You can turn off daily checks, backups and automatic capture. Disconnecting a repository leaves remote history and external authorizations in place. Automatic backups are off by default. Once enabled, the default limit is seven copies, adjustable from 1 to 365. Rotation follows a successful backup. Protect backups and local history as potentially sensitive files.

Clearing the WebView2 disk cache and resetting preferences preserve your content. To remove data, quit Quill and review local storage, external folders, exports, backups and remote copies separately. Use the [private reporting channel](SECURITY.md) for security concerns involving personal data.
