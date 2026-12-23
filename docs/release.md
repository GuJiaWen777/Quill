# 构建与校验 · Build and verification

[English](#english) · [Windows build](https://github.com/GuJiaWen777/Quill/actions/workflows/windows.yml) · [SignPath 准备材料](signpath.md)

## 中文

**适用范围**　此流程从 v1.10.0 发布后开始使用。原版 v1.10.0 的两个文件仍以[当时的 SHA-256](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0) 为准。即使版本号相同，重新编译的文件也可能不同。来源证明对应具体文件的摘要和构建提交。

### 校验下载

1. 从同一正式版下载要使用的包和 `SHA256SUMS.txt`。在目录中运行下方 PowerShell，将对应文件的 SHA-256 与清单核对。缺少清单的旧版本请对照发布说明。
2. 对提供来源证明的发行版，使用新版 GitHub CLI 执行下方校验。把版本号换成实际发布标签，按需修改文件后缀。若来源、标签或哈希不一致，暂停使用并核对下载来源。

```powershell
Get-FileHash -Algorithm SHA256 -Path .\Quill-*-x64.* | Format-List Path, Hash
Get-Content .\SHA256SUMS.txt
```

```powershell
$tag = Read-Host 'Release tag (vX.Y.Z)'
$file = "Quill-$($tag.TrimStart('v'))-Setup-x64.exe"
gh attestation verify $file --repo GuJiaWen777/Quill --source-ref "refs/tags/$tag" --signer-workflow GuJiaWen777/Quill/.github/workflows/windows.yml
```

如果验证的是主分支的测试构建，请把命令中的 `--source-ref "refs/tags/$tag"` 换为 `--source-digest <完整提交号>`，使用对应工作流记录的 40 位提交号。

便携版请把文件后缀换为 `-Portable-x64.zip`。校验 ZIP 原件，解压后的文件有各自的摘要。GitHub 来源证明用于核实构建来源。Windows 发布者身份需要另行申请 Authenticode 签名。

### 维护者流程

- 合并请求、推送到 `main`、推送 `v*` 标签以及手动运行可触发 [Windows 工作流](../.github/workflows/windows.yml)。纯 Markdown 或 `docs/` 改动跳过自动分支检查。标签必须与项目版本一致。
- Windows x64 在干净环境中使用 `npm ci`、`npm test` 和 `npm run build`。锁文件固定 JavaScript 和 Rust 依赖。完整构建生成安装包、便携包和只包含这两个文件的 `release/SHA256SUMS.txt`。执行 `node scripts/release.mjs verify` 复核。单独运行 `npm run portable` 后请勿沿用旧清单。
- 构建任务只有仓库读取权限。公开仓库的主分支和版本标签使用独立任务为两个文件和校验清单生成、验证来源证明。拉取请求没有签发权限。工作流不访问个人 Skill 仓库，不上传用户数据，也不创建 Release。
- 发布新版本前先更新 package.json、Cargo.toml 和 tauri.conf.json，核对 npm 与 Cargo 锁文件，在 Windows 上完成交互回归。创建未使用过的版本标签。仅使用对应标签成功运行后生成的 `Quill-Windows-x64` 制品，保留期 14 天。解开外层制品包，逐一验证其中三个文件后，将原文件附到待审 Release，复核后手动发布。避免重新压缩便携包或替换同名正式版附件。

## English

**Scope.** This workflow was introduced after v1.10.0. Verify the original v1.10.0 files against their [published SHA-256 values](https://github.com/GuJiaWen777/Quill/releases/tag/v1.10.0). Rebuilds can differ even at the same version. Each attestation applies to specific bytes and a specific source commit.

### Verify a download

Download a package and its `SHA256SUMS.txt` from the same release. Compare the matching digest with `Get-FileHash` using the PowerShell commands above. For older releases use the hashes in the notes. For attested builds, the GitHub CLI command above also checks the repository, tag and signing workflow. Enter the actual release tag. For a main branch build, replace the tag filter with `--source-digest` followed by the full commit ID from the workflow run. Use the suffix `-Portable-x64.zip` to verify the original portable archive. Stop and investigate any mismatch. Windows publisher verification requires a separate Authenticode signature.

### Maintainer workflow

1. Keep package, lockfile, Cargo and Tauri versions aligned. The [workflow](../.github/workflows/windows.yml) checks versions, tests and builds on Windows x64. It runs for pull requests, pushes to main, version tags and manual dispatches. Documentation-only branch changes are skipped. A version tag must equal `v` followed by the package version.
2. Use `npm ci`, `npm test`, `npm run build` and `node scripts/release.mjs verify` locally. Complete Windows desktop regression tests before tagging. Only full builds generate a fresh checksum manifest for both packages.
3. The build has read-only repository access. A separate job attests the two packages and checksum file for public main and version tag runs, then verifies all three against the commit. Pull requests cannot issue attestations. Publishing a release remains a manual decision.
4. For a new tag, download the successful tag run's `Quill-Windows-x64` artifact within 14 days. Unpack only the outer artifact. Verify the three files against the tag, attach them unchanged to a draft release, review and publish. Keep earlier release files intact.
