# Quill

[简体中文](README.md) · [User guide](docs/guide.en.md) · [Published releases](https://github.com/GuJiaWen777/Quill/releases/latest)

Quill is a Windows desktop app for managing agent skills across tools and reusing prompts. Compare copies before overwriting them, review upstream changes and save local versions for rollback. You can work offline and connect a private GitHub repository later.

## Get started

Download **[Quill v1.10.0 for Windows x64](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0)**. Both editions use WebView2. [Verify your download](docs/guide.en.md#verify-your-download).

| Edition | Start | Local data |
| --- | --- | --- |
| [Installer · EXE](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Setup-x64.exe) · 4.37 MiB | Run the EXE. Setup can download a missing runtime. | `%APPDATA%/Quill` |
| [Portable · ZIP](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Portable-x64.zip) · 5.77 MiB | Extract the entire ZIP to a writable folder and run `quill.exe`. Requires WebView2. | `data/` next to the program |

Save open editors and quit Quill from the tray before upgrading. Reuse the installation folder or replace the portable files while keeping `data/`. Upgrades keep your platform order and folders. Existing profiles stay in Simplified Chinese until you choose **设置 → 外观与语言 → English**.

1. In **Settings → Platforms & folders**, select tools, check their skill folders and save. Quill supports Cursor, Claude Code, Codex CLI, Pi, Hermes, OpenClaw and custom platforms.
2. Expand a skill in **Skills** to compare copies. For public GitHub sources, use **Upstream updates** to inspect changes before applying them to selected copies.
3. Use **Versions** to save a local profile. Git and a GitHub account are optional for local history. Review files for secrets before saving or sharing history.
4. Add a prompt such as `Review {{module}} for {{risk}}`. Press **Ctrl+Shift+Space** to find it, fill in the variables and copy. The template stays unchanged.

## Settings in v1.10.0

- Switch between English, Simplified Chinese and the Windows display language. Your prompts, skills and custom names keep their original text.
- Keep Quill in the tray, quit or ask each time you close the window. Record a custom shortcut for Quick copy.
- Keep 1–365 daily backups. A lower limit only takes effect after the next successful automatic backup.
- Review storage usage or clear the WebView2 disk cache. **About Quill** includes offline help, diagnostics and an uninstall wizard for verified installations.
- Preferences apply immediately. Save platform and folder changes separately. See [reset and uninstall](docs/guide.en.md#reset-or-uninstall) for what stays on disk.

![Quill settings in an isolated profile with a custom shortcut](docs/screenshots/settings-en.png)

## License, privacy and security

Quill project code uses the [MIT License](LICENSE). Dependencies keep their own licenses. See the [Git component notices](src-tauri/GIT-NOTICES.txt), [privacy notice](PRIVACY.md#english) and [private vulnerability reporting instructions](SECURITY.md#report-privately).

### Code signing policy

The original v1.10.0 packages are unsigned. Use their [published SHA-256 values](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0). Subsequent [Windows builds](https://github.com/GuJiaWen777/Quill/actions/workflows/windows.yml) include checksums. Main and version tag builds add GitHub provenance attestations. See [verification steps](docs/release.md#english) and the [proposed signing policy](docs/signpath.md#code-signing-policy).

## Build on Windows x64

Use Node.js 22.18+, stable Rust, a Windows compiler toolchain and WebView2.

```powershell
npm ci
npm run build
node scripts/release.mjs verify
npm test
npm run test:preferences
npm run test:portable
```

The build creates `release/Quill-1.10.0-Setup-x64.exe`, `release/Quill-1.10.0-Portable-x64.zip` and `release/SHA256SUMS.txt`. Publishing remains manual. See the [guide](docs/guide.en.md#development) for additional checks.
