# SignPath Foundation application preparation

[中文说明](#中文说明) · [Eligibility and conditions](https://signpath.org/terms) · [Application form](https://signpath.org/apply)

**Draft for maintainer review.** No application has been submitted by this workflow. Quill does not currently claim a SignPath certificate or sponsorship.

## Project summary

| Field | Proposed response |
| --- | --- |
| Project | Quill |
| Repository and maintainer | [GuJiaWen777/Quill](https://github.com/GuJiaWen777/Quill) · [GuJiaWen777](https://github.com/GuJiaWen777) |
| Project license | [MIT](../LICENSE). Third-party components retain their respective licenses. |
| Distribution | [Windows x64 releases](https://github.com/GuJiaWen777/Quill/releases) with an NSIS installer and a portable ZIP |
| Documentation | [English guide](guide.en.md) · [Chinese guide](guide.md) · [Privacy](../PRIVACY.md) · [Security](../SECURITY.md) |
| Sources and builds | [Workflow](../.github/workflows/windows.yml) · [Runs](https://github.com/GuJiaWen777/Quill/actions/workflows/windows.yml) · [Build verification](release.md) |
| Technology | Tauri 2, Rust, React, SQLite and WebView2 |
| Requested signing | Authenticode for the project-built Quill Windows executable and NSIS installer |

### Application text

Quill is a local-first Windows desktop utility for people working with agent skills and reusable prompts. Users can compare copies across platforms, review upstream changes, save local versions and optionally synchronize selected skill profiles with their own private GitHub repository. Core features work offline. We distribute an installer and a portable archive through GitHub Releases.

We seek free code signing so users can verify Quill's Windows binaries and detect changes after signing. GitHub Actions builds from version-controlled source with locked dependencies, runs frontend and backend tests, produces the packages and provides verifiable build provenance. Release publication is manual. We plan to require human approval for signing and to restrict signing to project-built binaries from reviewed release tags.

### Build evidence

The [first passing Windows run](https://github.com/GuJiaWen777/Quill/actions/runs/51327383597) built [commit dd603c6](https://github.com/GuJiaWen777/Quill/commit/dd603c62d88b054078699bac8cf66b20835932a7) on main. It passed 17 JavaScript/TypeScript tests and 33 Rust tests. The [GitHub attestation](https://github.com/GuJiaWen777/Quill/attestations/85786870) covers the installer, portable ZIP and checksum manifest from that run. This evidence applies to the CI build only. The earlier v1.10.0 release remains unchanged.

## Code signing policy

**Today.** GitHub artifact attestations establish provenance. The v1.10.0 Windows packages predate this automation and are unsigned. No signing keys or SignPath credentials are part of the repository.

**Proposed after approval.** The project owner would maintain the repository and review changes from external contributors. Before enrollment, name and confirm the actual signing approvers and any required separation of duties. Each signing request must receive manual approval. Restrict signing requests to reviewed releases with the product name `Quill` and the same product version in every signed binary.

1. Build the application from reviewed source using a SignPath-supported verifiable integration. Check the release tag and version metadata.
2. Sign the project-built installer payload and the project's portable executable before final packaging. Account for Tauri's NSIS bundle-type patch so it cannot modify an already signed binary. Check installer-generated executables with SignPath before including them in scope.
3. Sign the finished NSIS installer. Keep upstream components such as WebView2Loader.dll outside the project's signing requests. Preserve upstream notices and signatures.
4. Verify final Authenticode signatures and timestamps. Generate SHA-256 values and GitHub attestations over the exact final files only. Review the release manually.

## Before sending the form

- Confirm ownership and authority to license all project contributions, the project's licensing model and the eligibility of all packaged components. Review [Git component notices](../src-tauri/GIT-NOTICES.txt), the locked dependencies and the WebView2 system component with the Foundation. Record any required exceptions.
- Confirm the maintainer's contact address privately in the application. Confirm MFA for all members on GitHub and SignPath, author/reviewer/approver identities and the agreed release approval process. Keep private contact details and credentials out of Git.
- Provide the latest successful Windows run, current release links and any requested public adoption data. Explain the actual distribution and maintenance history. Acceptance is at the Foundation's discretion.
- Once accepted, publish the required attribution, confirmed roles and privacy link under **Code signing policy** on the homepage and release pages. Follow the current [Foundation requirements](https://signpath.org/terms) and verify the integration before advertising signed packages.

## 中文说明

这份材料供维护者申请免费签名时使用。上方包括项目介绍、构建证据、拟申请的签名范围和审批流程。提交前需确认联系人、双因素认证、审批角色、授权及第三方组件的资格。只在获得批准后添加基金会署名和正式签名声明。

当前已发布的 v1.10.0 保持原样。后续接入时需先处理 Tauri 对安装版主程序的标记写入，再完成签名、打包和最终校验，避免签名后文件字节发生变化。
