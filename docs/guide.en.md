# Quill v1.10.0 user guide

[简体中文](guide.md) · [Overview](../README.en.md) · [v1.10.0 release notes](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0) · [Settings](#settings) · [Reset or uninstall](#reset-or-uninstall) · [Moving to another device](#local-versions-and-migration)

## Verify your download

Choose the [Windows x64 installer](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Setup-x64.exe) or [portable ZIP](https://github.com/GuJiaWen777/Quill/releases/download/v1.10.0/Quill-1.10.0-Portable-x64.zip). The installer is unsigned. To verify your download, run this command in PowerShell in the download folder and compare the SHA-256 with the matching filename in the [release notes](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0).

```powershell
Get-FileHash -Algorithm SHA256 -Path .\Quill-1.10.0-*-x64.* | Format-List Path, Hash
```

Automated builds started after v1.10.0. For later packages with a `SHA256SUMS.txt` file, use the matching [checksum and provenance instructions](release.md#english). [Privacy](../PRIVACY.md#english) · [Security](../SECURITY.md#report-privately) · [MIT license](../LICENSE)

## Installation and upgrades

Use the x64 installer for Windows startup integration. The portable ZIP requires an existing WebView2 runtime. Extract all files to a writable folder and keep `portable.txt` and the DLL next to `quill.exe`. A portable copy keeps its database, preferences, default archives and browser data in `data/`. External skills and custom folders stay at their configured locations.

Before upgrading, save your work and quit from the tray. Run the new installer in the same location, or extract the portable ZIP over the existing files while retaining `data/`. Check your prompts, platforms and versions on first launch. A normal upgrade from v1.9.0 requires no reimport.

For a full offline copy, quit and copy the complete installed data folder (`%APPDATA%/Quill`) or the entire portable folder. Separately copy external skill folders and custom locations. To migrate from Electron, export a backup there, quit the old app and preview the ZIP in **Backup & restore**. You can skip installed skills if both apps already see the same files.

## Settings

![Settings in an isolated profile with a custom shortcut](screenshots/settings-en.png)

To switch from Chinese, go to **设置 → 外观与语言 → 界面语言** and choose **English**.

Use the category list to jump between sections. Desktop preferences take effect immediately. Platform and folder edits require **Save settings**. You can discard pending edits or keep working when prompted.

- **General** controls startup and closing. By default, closing the window keeps the tray and shortcut active. Choose exit to stop the app or ask to decide each time. In the ask dialog, OK exits and Cancel keeps the tray. Startup is off by default. An installed copy can open its window or start silently when you sign in. Portable and isolated instances leave Windows startup unchanged.
- **Appearance & language** controls the theme and UI language. New profiles follow the Windows display language, using Simplified Chinese for Chinese locales and English otherwise. Existing profiles without a language setting keep Simplified Chinese. You can switch manually without renaming your profiles or translating personal content.
- **Shortcuts** lets you record Ctrl or Alt with a letter, number, Space or F1–F12. Shift is optional. Esc cancels recording. If a shortcut is unavailable, the existing setting is kept. The default is Ctrl+Shift+Space.
- **Backup & restore** lets you export a ZIP and optionally include installed skills from enabled folders. Preview the contents before restoring. Daily backups are off by default. When enabled, Quill checks on activation, at startup and every half hour, creating at most one archive per local date. Choose 7 (default), 14, 30 or any integer from 1 to 365. A smaller limit applies after the next successful daily backup. Store manual exports separately.
- **Storage & data** shows database, archive, automatic backup, version history and disk cache sizes. Cache size is approximate. Clearing the disk cache requires confirmation and leaves cookies, local settings and files intact. WebView2 may repopulate it immediately. Archive and prompt export directories can be changed here.
- **Health check** helps investigate local configuration and file issues.
- **About Quill** offers an offline guide, project and feedback links, release notes, third-party notices and update checks. Daily checking is optional. Download and install updates manually. Copy diagnostics to share the version, mode, runtime and preference flags without paths, accounts, repository URLs or personal text.

### Reset or uninstall

Reset individual sections or use **Reset all preferences** to restore the system theme and language, tray behavior, shortcut and list defaults. It disables startup, daily backups and automatic update checks. If the default shortcut is unavailable, Quill keeps the previous one. Platform paths, enablement, order, prompts, skills, backups and saved versions stay in place. Platform defaults have their own control.

Back up your data first. **Uninstall Quill** appears only for a verified installation. Confirm to quit and launch the Windows wizard. Leave any application data removal option unchecked to retain your data. For portable copies, quit, keep `data/` and any external content, then remove the program files.

## Platforms and folders

Open **Settings → Platforms & folders**. Enable the tools you use, drag to reorder and save. Add the parent containing skill directories with a `SKILL.md` in each. New installations use directory detection. Previously configured locations take precedence.

| Tool | Default folders under the user home |
| --- | --- |
| Cursor | `.cursor/skills` |
| Claude Code | `.claude/skills` |
| Codex CLI | `.agents/skills` and an existing `.codex/skills` in the standard layout |
| Pi | `.pi/agent/skills` and `.agents/skills`. An absolute `PI_CODING_AGENT_DIR` overrides the first base directory. |
| Hermes | `.hermes/skills` |
| OpenClaw | `.openclaw/skills` |

A shared folder is scanned once. Its skills count toward each platform, while the combined view groups by directory name. A change to a shared file affects every tool using it. Disable a platform to pause exclusive scans and preserve bindings. Changing or removing a folder keeps its files but drops the associated source bindings. Restoring platform defaults resets built-in order and switches while keeping custom entries and configured paths.

## Compare skills and review updates

Expand a skill to compare file lists and content. UTF-8 line endings are ignored by default for local comparisons. Enable strict comparison for byte-level differences. Review suspected platform differences before confirming them. Confirmed copies are hidden by default in the differences filter. Include them again to review or revoke confirmation. A change to content, locations or platforms triggers a fresh comparison. Independent management stops cross-platform copying for that name. Upstream checks still work.

If a YAML header fails to parse, inspect the line and column. The repair action handles unquoted colon-space sequences in supported single-line name or description fields. Quill validates the change and archives the original. For other cases inspect the file manually. Edit a linked copy at its source. Use **Archive** to recover an earlier copy. If archiving fails, that overwrite stops.

For an existing copy, bind a public GitHub folder containing `SKILL.md` in **Skills → Upstream updates**. GitHub installs remember their source. A repository root follows its default branch. An explicit branch, tag or commit keeps that reference. Check for updates, inspect additions, removals and scripts, then select the copies to update. Review any local edits before applying the preview. You can save the successful updates to the active profile and decide separately whether to push its history.

## Local versions and migration

1. Open **Versions** and select copies in a local profile. Save with a description. A new profile starts empty. Duplicating one copies its saved history. Switching profiles changes the selection without installing files.
2. Optional automatic capture checks the current profile every minute while Quill runs. It saves changes locally and adds newly discovered copies. Explicit exclusions saved in the profile are respected. Missing files retain their last saved copy. Deselect and save to remove one from future restores.
3. To import, select a local skill, folder, repository containing `skills/` or a format 2 repository with `manifests/external.json`. Choose targets where needed. Preview and import selected entries to a new profile. Pinned Git entries require matching local copies. The source and its Git history remain untouched. The new profile starts without automatic capture or a remote.
4. To sync, install Git for Windows and sign in using GitHub CLI or Git Credential Manager. Enter the HTTPS URL or owner/repository of a private repository you control. Verify the connection and account. Confirm a push only after reviewing the complete history, including previously removed files. Each profile uses a `quill/<profile>` branch. In an empty repository the first push may become the default branch.
5. On another device configure the destination folders, connect and pull the profile. Pulling changes local history only. Preview a saved version, map unmatched targets and restore selected copies. Missing items are preselected. Select differing copies explicitly to archive and replace them. Pull and restore pause automatic capture. Review before enabling it again.

If histories diverge, save your local work and keep a separate local copy before pulling. Saving a rollback as a new version lets you push it to other devices. Review secrets before saving any history. Filename checks cannot detect credentials embedded in prose or scripts.

Daily backups contain the prompt database, app configuration and archive. ZIP backups omit version history and machine preferences. For offline migration include `skill-library.git` and `library.json` together. Desktop preferences live in `desktop.json`.

## Prompts and quick copy

Click the tray icon, use **Quick copy**, press Ctrl+Shift+Space or run `quill.exe --quick`. Search by title, body or category. Favorites appear first. Press Enter to copy and Esc to dismiss. Add a variable such as `{{topic}}` directly in the body. Fill it in when copying. The saved template stays intact. The editor keeps up to 50 revisions per prompt.

Import UTF-8 Markdown or JSON from **Prompts**. Preview up to 1,000 prompts or 10 MiB per batch. Matching title and body pairs are skipped. Markdown uses the YAML title and tags, then the first level-one heading or filename for a missing title. JSON accepts an object, an array or an object containing a prompts array.

```json
[{"title":"Review","body":"Find risks in {{module}} and suggest tests.","tags":["Engineering"]}]
```

## Development

Install Node.js 22.18+, stable Rust, a Windows x64 toolchain and WebView2. Run `npm ci`, then `npm run dev` or `npm run build`. The first build downloads Rust dependencies and packaging tools. Full builds write both packages and `SHA256SUMS.txt` to `release/`. Verify them with `node scripts/release.mjs verify`.

Run `npm test` for unit checks. After building, use `npm run test:preferences`, `test:platforms`, `test:portable`, `test:e2e`, `test:safety`, `test:setup` and `test:import` with npm run. Desktop tests use temporary profiles. Set `QUILL_TEST_PREVIOUS_ZIP` to a trusted earlier portable ZIP for history compatibility and `QUILL_TEST_MIGRATION_ROOT` to an existing format 2 checkout for a temporary restore. Remote write tests require a separate, explicitly selected test repository.
